// SOURCING: bun:test over the two ports `ports.ts` names, held to the app's own
// implementations: `theorem/app-compute.ts`'s `appCompute()` and
// `python/runner.ts`'s `runInBrowser`. The SDK is served to App builds and its
// declarations are made from its source, so it cannot name an app-internal
// module; these ports are how it asks for the same thing without naming it. What
// holds them together is this file: the assignment fails to compile when either
// side moves.
import { describe, expect, test } from 'bun:test'
import { appCompute } from '@/lib/theorem/app-compute'
import { runInBrowser } from '@/lib/python/runner'
import type { BrowserPython, Science } from './science'
import { Science as ScienceClass } from './science'
import type { ComputePort, PythonOutcome, PythonRequest } from './ports'

describe("the SDK's ports, as the app provides them", () => {
  test('a computation is the port the analysis submits to', () => {
    const port: ComputePort = appCompute()
    expect(typeof port.call).toBe('function')
    expect(typeof port.output).toBe('function')
  })

  test("the page's Python is the port a browser analysis runs in", () => {
    const browser: BrowserPython = { run: runInBrowser }
    const science: Science = new ScienceClass({ browser })
    expect(science.targets().map((target) => target.target)).toEqual([
      'browser',
    ])
    // The request it would make is the one the worker takes, field for field.
    const request: PythonRequest = {
      code: 'x = 1',
      packages: ['numpy'],
      files: { 'data.csv': 'a,b' },
      session: 'one',
    }
    expect(Object.keys(request).sort()).toEqual([
      'code',
      'files',
      'packages',
      'session',
    ])
  })

  test('a run of the page says how it ended, in the vocabulary a receipt reads', () => {
    const outcome: PythonOutcome = {
      stdout: '',
      stderr: '',
      durationMs: 1,
      value: { json: 6 },
    }
    // A value is JSON when it can be, and a repr when it cannot.
    expect('json' in outcome.value! ? outcome.value.json : undefined).toBe(6)
  })
})
