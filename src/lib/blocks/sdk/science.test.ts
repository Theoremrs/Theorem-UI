// SOURCING: bun:test over science.ts (SPEC 4.4/TR-10 of the spec zip — the
// plan's AC-10) against a fake of the backend's compute routes that keeps their
// rules: a job is started once and answers by id afterwards, `cancel` stops a
// running job and leaves a finished one alone, the result carries its value,
// its outputs by reference and the environment receipt it was produced in, and
// a client that comes back reads the job's state from the store rather than
// from what it last saw.
import { describe, expect, test } from 'bun:test'
import { digestOf } from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type { ModelView } from './adapters/contract'
import { Refused } from './refusal'
import {
  SCIENCE_LIMITS,
  Science,
  bindingOf,
  computeRequestOf,
  reopenAnalysis,
  stillBinds,
} from './science'
import type {
  AnalysisReceipt,
  AnalysisRequest,
  ComputeRequestRecord,
  JobView,
} from './science'

// --- the run, the object, and a view of the model --------------------------

const SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'reference-gradient-descent',
  position: '1',
  contentDigest: 'sha256:reference-gradient-descent',
}

const RUN: RunRef = {
  schema: 'theorem.artifact-runtime/1',
  id: 'run/gradient-descent',
  source: SOURCE,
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

const MOMENT: ObservationRef = {
  schema: 'theorem.artifact-runtime/1',
  runId: RUN.id,
  index: '3',
  domain: 'event',
  time: '3',
  stateDigest: 'sha256:0000',
}

/** The read side of one object, as `modelView` gives it to an adapter. */
function view(given: {
  id?: string
  revision?: string
  state?: unknown
}): ModelView {
  const id = given.id ?? 'descent/point'
  const revision = given.revision ?? '3'
  const state = given.state ?? { x: -1.7, y: 1.35 }
  const instance = {
    schema: 'theorem.artifact-sdk/1' as const,
    id,
    definition: { id: 'theorem.example/descent-point', version: '1' },
    slot: `object/${id}`,
    revision,
    state,
  }
  return {
    revision: '4',
    objects: () => [instance],
    object: (asked) => (asked === id ? instance : undefined),
    state: (asked) => (asked === id ? state : undefined),
    definition: () => undefined,
    subscribe: () => () => {},
  }
}

// --- the backend's compute routes, as this page reaches them ---------------

/**
 * A compute backend that keeps a job's own record: what was submitted, what
 * state it reached, what it produced, and the environment receipt that pins
 * the packages it ran with. Nothing here is read from the client.
 */
function backend(
  given: { lock?: string; outputs?: Array<{ name: string }> } = {},
) {
  const jobs = new Map<string, { id: string; state: string; view: JobView }>()
  const calls: Array<Record<string, unknown>> = []
  let started = 0
  const lock =
    given.lock ??
    'sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730'

  const finish = (id: string, result: unknown) => {
    const held = jobs.get(id)
    if (!held || held.state === 'cancelled') return
    held.state = 'succeeded'
    held.view = {
      ...held.view,
      state: 'succeeded',
      result,
      outputs: (given.outputs ?? [{ name: 'loss.png' }]).map(
        (output, index) => ({
          ...output,
          bytes: 4 + index,
          media_type: 'image/png',
          digest: `sha256:output-${index}`,
          url: `/api/compute/v1/jobs/${id}/outputs/${output.name}`,
          ref: { job: id, output: output.name },
        }),
      ),
    }
  }

  const call = async (body: Record<string, unknown>) => {
    calls.push(body)
    const action = String(body.action)
    if (action === 'submit') {
      const id = `cj_${++started}`
      const held = { id, state: 'running', view: { id, state: 'running' } }
      jobs.set(id, held)
      return held.view
    }
    const id = String(body.job)
    const held = jobs.get(id)
    if (!held)
      throw Object.assign(new Error(`no job ${id}`), {
        status: 404,
        code: 'not_found',
      })
    if (action === 'status' || action === 'result') return held.view
    if (action === 'cancel') {
      if (held.state !== 'succeeded' && held.state !== 'failed') {
        held.state = 'cancelled'
        held.view = { ...held.view, state: 'cancelled' }
      }
      return held.view
    }
    if (action === 'receipt')
      return {
        job: id,
        environment: {
          id: 'scientific',
          python_version: '3.13.12',
          lock_digest: lock,
          extras: [],
          requirements: [],
        },
        source_digest: 'sha256:source',
        inputs: [],
      }
    throw new Error(`the fake backend has no ${action}`)
  }

  const output = async (job: string, name: string) => {
    const held = jobs.get(job)
    if (!held) throw new Error(`no job ${job}`)
    if (!(held.view.outputs ?? []).some((each) => each.name === name))
      throw new Error(`job ${job} has no output ${name}`)
    return { bytes: new Uint8Array([137, 80, 78, 71]), mediaType: 'image/png' }
  }

  return { jobs, calls, call, output, finish }
}

const computeOf = (fake: ReturnType<typeof backend>) => ({
  call: fake.call,
  output: fake.output,
})

const request = async (
  over: Partial<AnalysisRequest> = {},
): Promise<AnalysisRequest> => ({
  binding: await bindingOf(view({}), {
    object: 'descent/point',
    run: RUN,
    at: MOMENT,
  }),
  source: 'import numpy as np\nresult = float(np.eye(2).trace())',
  environment: { id: 'scientific', extras: [] },
  outputs: ['loss.png'],
  ...over,
})

// --- the binding ----------------------------------------------------------

describe('an analysis is bound to the state it read and the run it read it in', () => {
  test('the binding is one object, at its revision, under its run and moment', async () => {
    const binding = await bindingOf(view({}), {
      object: 'descent/point',
      run: RUN,
      at: MOMENT,
    })
    expect(binding.run.id).toBe('run/gradient-descent')
    expect(binding.object).toEqual({
      id: 'descent/point',
      definition: { id: 'theorem.example/descent-point', version: '1' },
    })
    // The revision the object was read at: what a conditional write checks, and
    // what a late result is compared against.
    expect(binding.revision).toBe('3')
    expect(binding.at?.index).toBe('3')
    expect(binding.inputs).toEqual([
      { name: 'state', value: { x: -1.7, y: 1.35 } },
    ])
    // The inputs by digest, so a result can say what it was computed from —
    // recomputed here from the binding's own two parts, and not a marker.
    expect(binding.digest).toBe(
      await digestOf({ object: binding.object, inputs: binding.inputs }),
    )
    // The same object at another state is another binding, not another name for
    // this one.
    const moved = await bindingOf(view({ state: { x: 0, y: 0 } }), {
      object: 'descent/point',
      run: RUN,
    })
    expect(moved.digest).not.toBe(binding.digest)
  })

  test('an object the model does not hold is refused, not sent as undefined', async () => {
    await expect(
      bindingOf(view({}), { object: 'descent/missing', run: RUN }),
    ).rejects.toBeInstanceOf(Refused)
  })

  test('the compute request is the backend’s own record, with the inputs by name', async () => {
    const held = await request()
    const record: ComputeRequestRecord = computeRequestOf(held)
    // Every key is one `job.rs` parses with `deny_unknown_fields`.
    expect(Object.keys(record).sort()).toEqual([
      'environment',
      'inputs',
      'outputs',
      'source',
    ])
    expect(record.inputs).toEqual({ state: { value: { x: -1.7, y: 1.35 } } })
    expect(record.environment).toEqual({ id: 'scientific', extras: [] })
    expect(record.outputs).toEqual(['loss.png'])
  })

  test('a request with no source is refused before anything is submitted', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    await expect(
      science.submit(await request({ source: '  ' })),
    ).rejects.toBeInstanceOf(Refused)
    expect(fake.calls).toHaveLength(0)
  })
})

// --- the compute target ---------------------------------------------------

describe('the compute target runs the interface’s own environment', () => {
  test('a submit is one call, and the submission names the job it made', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    const submission = await science.submit(await request())
    expect(submission.job).toBe('cj_1')
    expect(fake.calls[0]?.action).toBe('submit')
    expect(await science.state(submission)).toBe('running')
  })

  test('a settled receipt names the value, the outputs by reference and the environment that pinned it', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    const held = await request()
    const submission = await science.submit(held)
    fake.finish(submission.job, 56.25)
    const receipt = await science.receipt(submission)
    expect(receipt.state).toBe('succeeded')
    expect(receipt.result).toBe(56.25)
    // Outputs are references the store can answer by; the bytes are not copied
    // into the receipt.
    expect(receipt.outputs).toEqual([
      {
        job: 'cj_1',
        output: 'loss.png',
        url: '/api/compute/v1/jobs/cj_1/outputs/loss.png',
        digest: 'sha256:output-0',
        bytes: 4,
        mediaType: 'image/png',
      },
    ])
    // The environment the numbers came from, as its own receipt pinned it.
    expect(receipt.environment.lock).toBe(
      'sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730',
    )
    expect(receipt.environment.python).toBe('3.13.12')
    // What reproduces it from the artifact alone.
    expect(receipt.recipe.source).toBe(held.source)
    expect(receipt.recipe.environment).toEqual({ id: 'scientific', extras: [] })
    // And the inputs it was computed from, kept with the result.
    expect(receipt.binding.inputs).toEqual([
      { name: 'state', value: { x: -1.7, y: 1.35 } },
    ])
    expect(receipt.limits.durability).toBe('job')
  })

  test('an output is read by its reference, with the media type it was saved as', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    const submission = await science.submit(await request())
    fake.finish(submission.job, 1)
    const bytes = await science.output(submission, 'loss.png')
    expect(bytes.mediaType).toBe('image/png')
    expect([...bytes.bytes]).toEqual([137, 80, 78, 71])
    await expect(science.output(submission, 'missing.png')).rejects.toBeTruthy()
  })
})

// --- late and cancelled results -------------------------------------------

describe('a late or cancelled result cannot overwrite the model', () => {
  test('a binding stops binding once the object has moved on', async () => {
    const binding = await bindingOf(view({}), {
      object: 'descent/point',
      run: RUN,
    })
    expect(stillBinds(binding, view({}))).toBe(true)
    // The same object, one edit later: the result belongs to what it was asked
    // about, not to what the scene became.
    expect(stillBinds(binding, view({ revision: '4' }))).toBe(false)
    // A definition that moved is not the same subject either.
    const moved = view({})
    expect(
      stillBinds(binding, {
        ...moved,
        object: () => ({
          ...moved.objects()[0]!,
          definition: { id: 'theorem.example/descent-point', version: '2' },
        }),
      }),
    ).toBe(false)
  })

  test('a completion that arrives after the model changed keeps its own run and is not applied', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    const binding = await bindingOf(view({}), {
      object: 'descent/point',
      run: RUN,
      at: MOMENT,
    })
    const submission = await science.submit(
      await request({ binding, source: 'result = 1' }),
    )
    fake.finish(submission.job, 0.65)
    const receipt = await science.receipt(submission)
    // The value is retained under the run and revision it was asked for, and
    // the current model is not what it was asked about.
    expect(receipt.result).toBe(0.65)
    expect(receipt.binding.run.id).toBe('run/gradient-descent')
    expect(receipt.binding.revision).toBe('3')
    expect(receipt.binding.at?.index).toBe('3')
    expect(stillBinds(receipt.binding, view({ revision: '9' }))).toBe(false)
  })

  test('cancelling a second job leaves the first alone and reports the second cancelled', async () => {
    const fake = backend()
    const science = new Science({ compute: computeOf(fake) })
    const first = await science.submit(await request({ source: 'result = 1' }))
    const second = await science.submit(await request({ source: 'result = 2' }))
    fake.finish(first.job, 1)
    const cancelled = await science.cancel(second)
    expect(cancelled.state).toBe('cancelled')
    const firstReceipt = await science.receipt(first)
    expect(firstReceipt.state).toBe('succeeded')
    expect(firstReceipt.result).toBe(1)
    // A cancelled job's result is not a result: the value is absent, and the
    // state says why.
    const secondReceipt = await science.receipt(second)
    expect(secondReceipt.state).toBe('cancelled')
    expect(secondReceipt.result).toBeUndefined()
  })

  test('a client that reconnects reads the job’s state from the store', async () => {
    const fake = backend()
    const before = new Science({ compute: computeOf(fake) })
    const first = await before.submit(await request({ source: 'result = 1' }))
    const second = await before.submit(await request({ source: 'result = 2' }))
    await before.cancel(second)
    fake.finish(first.job, 3)
    // A new page, with no memory of either job: the same two ids answer.
    const after = new Science({ compute: computeOf(fake) })
    expect(await after.state(first)).toBe('succeeded')
    expect(await after.state(second)).toBe('cancelled')
    expect((await after.receipt(first)).result).toBe(3)
  })
})

// --- the two targets' lifecycles ------------------------------------------

describe('a browser worker and a compute job keep different things', () => {
  test('each target declares what it keeps and how often an analysis may run', () => {
    expect(SCIENCE_LIMITS.browser.durability).toBe('page')
    expect(SCIENCE_LIMITS.compute.durability).toBe('job')
    // Never per frame: an analysis is submitted at a declared boundary.
    expect(SCIENCE_LIMITS.browser.cadence).toBe('boundary')
    expect(SCIENCE_LIMITS.compute.cadence).toBe('boundary')
    expect(SCIENCE_LIMITS.browser.interruption).toContain('heap')
    expect(SCIENCE_LIMITS.compute.interruption).toContain('job')
  })

  test('an interrupted browser run takes its heap with it, and what remains is the recipe', async () => {
    let stopped = false
    const science = new Science({
      browser: {
        // The page's worker: it never answers, and stopping it ends the run.
        run: () => new Promise(() => {}),
        stop: () => {
          stopped = true
        },
      },
    })
    const held = await request({ environment: { id: 'pyodide' } })
    const submission = await science.submit(held, 'browser')
    expect(submission.job).toStartWith('page-')
    const cancelled = await science.cancel(submission)
    expect(stopped).toBe(true)
    expect(cancelled.state).toBe('cancelled')
    // The heap is gone: no outputs can be read, and the value is not claimed.
    expect(cancelled.result).toBeUndefined()
    expect(cancelled.limits.durability).toBe('page')
    // What remains is what the artifact keeps: the source and the inputs.
    expect(cancelled.recipe.source).toBe(held.source)
    expect(cancelled.binding.inputs[0]?.name).toBe('state')
    const noOutput = await science
      .output(submission, 'loss.png')
      .catch((error: unknown) => error)
    expect(noOutput).toBeInstanceOf(Refused)
    expect((noOutput as Refused).code).toBe('output-unknown')
  })

  test('a browser run that answered names the interpreter it ran in', async () => {
    const science = new Science({
      browser: {
        run: async () => ({
          stdout: 'hello\n',
          stderr: '',
          durationMs: 12,
          value: { json: 0.95625 },
          python: '3.14.0',
          pyodide: '0.29.3',
          figures: [],
          files: [],
          loaded: ['numpy'],
        }),
      },
    })
    const submission = await science.submit(await request(), 'browser')
    const receipt = await science.receipt(submission)
    expect(receipt.state).toBe('succeeded')
    expect(receipt.result).toBe(0.95625)
    expect(receipt.environment.id).toBe('pyodide')
    expect(receipt.environment.python).toBe('3.14.0')
    expect(receipt.logs?.stdout).toBe('hello\n')
  })

  test('a target the page cannot reach is refused, naming what it would need', async () => {
    const science = new Science({})
    await expect(science.submit(await request())).rejects.toBeInstanceOf(
      Refused,
    )
  })
})

// --- reopening without the page -------------------------------------------

describe('saved outputs reopen without the original page', () => {
  const settled = async (fake: ReturnType<typeof backend>) => {
    const science = new Science({ compute: computeOf(fake) })
    const submission = await science.submit(await request())
    fake.finish(submission.job, 0.8)
    const receipt = await science.receipt(submission)
    return { receipt, job: submission.job }
  }

  test('a receipt and a client re-read the result and every output by reference', async () => {
    const fake = backend()
    const { receipt } = await settled(fake)
    // Stored as JSON, as the artifact store keeps it: a new page reads it back.
    const stored = JSON.parse(JSON.stringify(receipt)) as AnalysisReceipt
    const opened = await reopenAnalysis(stored, computeOf(fake))
    expect(opened.result).toBe(0.8)
    expect(opened.outputs.map((output) => output.name)).toEqual(['loss.png'])
    expect([...opened.outputs[0]!.bytes]).toEqual([137, 80, 78, 71])
    expect(opened.outputs[0]!.mediaType).toBe('image/png')
  })

  test('a result reopened against another environment lock is refused', async () => {
    const fake = backend()
    const { receipt, job } = await settled(fake)
    // The same job id, on a host whose environment is not the one that produced
    // the numbers: the same name is not the same packages.
    const moved = backend({ lock: 'sha256:another-environment' })
    moved.jobs.set(job, fake.jobs.get(job)!)
    await expect(
      reopenAnalysis(receipt, computeOf(moved)),
    ).rejects.toBeInstanceOf(Refused)
  })

  test('a receipt with no job behind it is refused, not replayed from memory', async () => {
    const fake = backend()
    const { receipt } = await settled(fake)
    fake.jobs.clear()
    await expect(
      reopenAnalysis(receipt, computeOf(fake)),
    ).rejects.toBeInstanceOf(Refused)
  })
})
