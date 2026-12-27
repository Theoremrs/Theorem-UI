// SOURCING: a module Web Worker bundled into one script (vite-bundled-source.ts),
// started on an origin of its own (frame.ts), and json-rpc-2.0 over the port it
// is handed (sandbox/protocol.ts): the page's side of the Python worker. A run
// past its time is stopped by ending the worker, since Pyodide is interrupted
// from another thread only through a SharedArrayBuffer, which needs a
// cross-origin-isolated page; the next run starts a new one.
import { call, rpcOver } from '../blocks/sandbox/protocol'
import { startIsolatedWorker } from './frame'
import type { PythonRequest, PythonRunResult, PythonStream } from './runtime'

export interface PythonWorkerMethods {
  'python.run': {
    params: { request: PythonRequest }
    result: PythonRunResult & {
      python: string
      pyodide: string
      loadMs: number
    }
  }
}

/** How much of each output stream comes back: its start and its end. */
export const OUTPUT_LIMITS: Record<PythonStream, number> = {
  stdout: 24_000,
  stderr: 12_000,
}

/** What a run in the browser came to. */
export type BrowserPythonOutcome = Partial<
  PythonWorkerMethods['python.run']['result']
> & {
  stdout: string
  stderr: string
  durationMs: number
  /** The run was stopped at its time limit; what it printed until then is kept. */
  timedOut?: true
}

/** A Python that runs one request at a time and can be stopped. */
export interface PythonEngine {
  run: (
    request: PythonRequest,
    onOutput: (stream: PythonStream, text: string) => void,
  ) => Promise<PythonWorkerMethods['python.run']['result']>
  stop: () => void
  /** True once the worker has failed and been torn down, even between runs. */
  failed?: () => boolean
}

/**
 * The page's Python worker, started on first use. It runs the agent's code, so
 * the page serves it one method, its output, and takes nothing else from it.
 */
export function workerEngine(
  start: typeof startIsolatedWorker = startIsolatedWorker,
): PythonEngine {
  const channel = new MessageChannel()
  const rpc = rpcOver(channel.port1)
  let onOutput: (stream: PythonStream, text: string) => void = () => {}
  rpc.addMethod('python.output', (params) => {
    const { stream, text } = (params ?? {}) as Record<string, unknown>
    if (
      (stream === 'stdout' || stream === 'stderr') &&
      typeof text === 'string'
    )
      onOutput(stream, text)
  })
  // A worker that cannot load, or throws outside a call, fails and cleans up
  // now rather than hanging a later run until its time limit.
  let end: (() => void) | undefined
  let stopped = false
  let failure: string | undefined
  const isClosed = () => stopped || Boolean(failure)
  const teardown = () => {
    const stopWorker = end
    end = undefined
    if (stopWorker) stopWorker()
    else channel.port2.close()
    channel.port1.close()
  }
  const fail = (reason: string) => {
    if (isClosed()) return
    failure = reason
    teardown()
    rpc.rejectAllPendingRequests(reason)
  }
  const failed = (message: string) =>
    fail(`The Python worker failed: ${message || 'it could not be loaded.'}`)
  // The worker's code is fetched on first use, not with the page. A call made
  // before the worker listens waits on the port.
  void import('./python.worker.ts?bundled')
    .then(({ default: script }) => {
      if (isClosed()) {
        channel.port2.close()
        return
      }
      const stopWorker = start(script, channel.port2, failed)
      if (isClosed()) stopWorker()
      else end = stopWorker
    })
    .catch((error: unknown) => {
      if (isClosed()) {
        channel.port2.close()
        return
      }
      failed(error instanceof Error ? error.message : '')
    })
  channel.port1.onmessageerror = () =>
    fail('The Python worker sent a message that could not be read.')
  return {
    run: (request, output) => {
      if (stopped)
        return Promise.reject(new Error('The Python worker was stopped.'))
      if (failure) return Promise.reject(new Error(failure))
      onOutput = output
      return call<PythonWorkerMethods, 'python.run'>(rpc, 'python.run', {
        request,
      })
    },
    stop: () => {
      if (stopped) return
      stopped = true
      rpc.rejectAllPendingRequests('The Python worker was stopped.')
      teardown()
    },
    failed: () => Boolean(failure),
  }
}

/** Keeps the start and the end of a stream past its limit, and says how much is left out. */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  const head = Math.floor(limit / 3)
  const tail = limit - head
  return `${text.slice(0, head)}\n[${text.length - limit} characters left out]\n${text.slice(-tail)}`
}

let engine: PythonEngine | null = null
let queue: Promise<unknown> = Promise.resolve()

/**
 * Runs a request in the page's Python, after any run before it, for at most
 * `timeoutMs` from when it starts. A run that does not finish in time is
 * stopped with the worker; one whose worker failed leaves it to be started
 * again.
 */
export function runInBrowser(
  request: PythonRequest,
  timeoutMs: number,
  start: () => PythonEngine = workerEngine,
): Promise<BrowserPythonOutcome> {
  const turn = queue.then(async (): Promise<BrowserPythonOutcome> => {
    if (engine?.failed?.()) {
      engine.stop()
      engine = null
    }
    const current = (engine ??= start())
    const output: Record<PythonStream, string> = { stdout: '', stderr: '' }
    const streams = () => ({
      stdout: clip(output.stdout, OUTPUT_LIMITS.stdout),
      stderr: clip(output.stderr, OUTPUT_LIMITS.stderr),
    })
    const began = performance.now()
    const elapsed = () => Math.round(performance.now() - began)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs)
    })
    try {
      const result = await Promise.race([
        current.run(request, (stream, text) => {
          output[stream] += text
        }),
        late,
      ])
      if (result === 'late') {
        current.stop()
        engine = null
        return { ...streams(), durationMs: elapsed(), timedOut: true }
      }
      return { ...result, ...streams(), durationMs: elapsed() }
    } catch (error) {
      current.stop()
      engine = null
      throw error
    } finally {
      clearTimeout(timer)
    }
  })
  queue = turn.catch(() => {})
  return turn
}

/** Forgets the page's Python, for tests. */
export function resetBrowserPython() {
  engine?.stop()
  engine = null
  queue = Promise.resolve()
}
