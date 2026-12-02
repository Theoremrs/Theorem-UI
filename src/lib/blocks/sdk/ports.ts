// SOURCING: none: the two ports the scientific-Python binding reaches —
// Theorem's computations (`theorem/app-compute.ts`, which calls
// `/api/compute/v1/calls`) and the page's own Python (`python/runner.ts`, which
// starts the worker) — as THIS library names them. `@theorem/sdk` is served to
// App builds as source and checked against declarations made from it, so it may
// name only itself, its sibling libraries and `@theorem/runtime`: an app-internal
// import (`@/lib/...`) would be a module neither an App nor a declaration can
// resolve. What the app has instead satisfies these structurally, and
// `ports.test.ts` holds the two to that: `appCompute()` is a `ComputePort` and
// `runInBrowser` is a `BrowserPython`'s `run`.

export interface ComputeOutput {
  bytes: Uint8Array
  mediaType: string
}

/**
 * What this layer asks of a computation interface: submit, read, cancel and
 * fetch an output by reference, over the job vocabulary the backend parses.
 */
export interface ComputePort {
  call: (request: Record<string, unknown>) => Promise<unknown>
  output: (job: string, name: string) => Promise<ComputeOutput>
}

/** The Python a run is, as the page's worker takes it. */
export interface PythonRequest {
  code: string
  /** Installed with micropip before the run, beyond what the imports load. */
  packages?: string[]
  /** Text files written to the working directory before the run. */
  files?: Record<string, string>
  /** Runs naming the same session share their variables and directory. */
  session?: string
}

/**
 * What one run of the page's Python came to: its streams, how long it took, and
 * — when it made one — the value, the traceback, the figures and the files. A
 * run stopped at its time limit says so rather than looking finished.
 */
export interface PythonOutcome {
  stdout: string
  stderr: string
  durationMs: number
  /** The run was stopped at its time limit; what it printed until then is kept. */
  timedOut?: true
  /** The last expression's value, as JSON or as a repr when JSON could not hold it. */
  value?: { json: unknown } | { repr: string; truncatedFrom?: number }
  /** The traceback, from the run's own code down, when it raised. */
  error?: string
  figures?: ReadonlyArray<unknown>
  files?: ReadonlyArray<unknown>
  /** Packages this run loaded that earlier runs had not. */
  loaded?: ReadonlyArray<string>
  python?: string
  pyodide?: string
  loadMs?: number
}
