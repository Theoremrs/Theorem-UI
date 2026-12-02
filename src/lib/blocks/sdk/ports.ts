// SOURCING: none: the ports this library asks other layers for — Theorem's
// computations (`theorem/app-compute.ts`, which calls `/api/compute/v1/calls`),
// the page's own Python (`python/runner.ts`, which starts the worker) and the
// evidence binding a reading is kept under (`annotate/evidence.ts`) — as THIS
// library names them. `@theorem/sdk` is served to App builds as source and
// checked against declarations made from it, so it may name only itself, its
// sibling libraries and `@theorem/runtime`: an app-internal import (`@/lib/...`)
// would be a module neither an App nor a declaration can resolve. What the app
// has instead satisfies these structurally, and `ports.test.ts` holds each to
// that: `appCompute()` is a `ComputePort`, `runInBrowser` is a `BrowserPython`'s
// `run`, and `@theorem/annotate`'s own `EvidenceBinding` is the binding an
// instrument makes.
//
// The evidence binding is named here rather than imported from the annotation
// library for the same reason the engines are not exported: `@theorem/annotate`
// is React components over npm packages, so an import of it from a module of
// this library would be every App's dependency — one that pinned none of them
// would fetch them over the network to build an App that only measures.
import type { ObservationRef, SelectionRef, SubjectRef } from '@theorem/runtime'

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

/** A state as evidence: the moment it was read at, and the state itself. */
export interface Evidence {
  observation: ObservationRef
  /** Canonical JSON of the state as the codec wrote it. */
  state: string
}

/**
 * How a claim reads a value from a state: the instrument's own name for the
 * read, its version, and the read itself. Code, not data — it is written where
 * the claim is made.
 */
export interface Derivation {
  name: string
  version: string
  read: (written: unknown) => unknown
}

/** What a claim takes to be true of its subject, in the claim's own words. */
export interface Assumption {
  statement: string
  holds: (written: unknown) => boolean
}

/**
 * Where a reading is bound: the subject it was read of, the moment it read and
 * the state it showed, the derivation that reads that state again the one way it
 * was read, and the assumption its words were written under.
 */
export interface EvidenceBinding {
  subject: SubjectRef
  selection?: SelectionRef
  evidence?: Evidence
  derivation?: Derivation
  assumption?: Assumption
}
