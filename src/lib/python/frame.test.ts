// The boundary between the page and the Python worker. That a browser holds the
// frame to it is scripts/e2e/python-isolation.mjs.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { bundledSource } from '../../../vite-bundled-source'
import {
  FRAME_FAILED,
  FRAME_READY,
  FRAME_SCRIPT,
  FRAME_START,
  PYTHON_SANDBOX,
  startIsolatedWorker,
} from './frame'
import { answerPythonRequest } from './operations'
import { resetBrowserPython, runInBrowser, workerEngine } from './runner'
import { rpcOver, serve } from '../blocks/sandbox/protocol'
import type { PythonWorkerMethods } from './runner'

const ends: Array<() => void> = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
  resetBrowserPython()
})

/** A started frame, its window's posts caught in place of the browser's. */
function started() {
  const channel = new MessageChannel()
  const failures: Array<string> = []
  const end = startIsolatedWorker('the script', channel.port2, (message) =>
    failures.push(message),
  )
  ends.push(end)
  const frame = [...document.querySelectorAll('iframe')].at(-1)!
  const posted: Array<Array<unknown>> = []
  frame.contentWindow!.postMessage = (...args: Array<unknown>) =>
    void posted.push(args)
  const says = (data: unknown, source: unknown = frame.contentWindow) =>
    window.dispatchEvent(Object.assign(new Event('message'), { data, source }))
  return { frame, posted, says, failures, end, port: channel.port2 }
}

test('the frame runs scripts on an origin of its own and nothing else', () => {
  const { frame } = started()
  expect(PYTHON_SANDBOX).toBe('allow-scripts')
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('allow')).toBeNull()
  expect(frame.referrerPolicy).toBe('no-referrer')
  expect(frame.hidden).toBe(true)
})

test('the port goes once, to the frame that was made and to no other window', () => {
  const { posted, says, port } = started()
  says({ type: FRAME_READY }, window)
  says({ type: FRAME_READY }, null)
  expect(posted).toEqual([])
  says({ type: FRAME_READY })
  says({ type: FRAME_READY })
  expect(posted).toEqual([
    [{ type: FRAME_START, script: 'the script' }, '*', [port]],
  ])
})

test('only the frame can report that the worker failed', () => {
  const { says, failures } = started()
  says({ type: FRAME_FAILED, message: 'from-other-window' }, window)
  says({ type: FRAME_FAILED, message: 'no module worker' })
  says({ type: FRAME_FAILED, message: { not: 'text' } })
  expect(failures).toEqual(['no module worker', ''])
})

test('ending the worker removes its frame, closes an untransferred port, and stops listening', () => {
  const { frame, says, failures, end, port } = started()
  const close = spyOn(port, 'close')
  const disconnect = spyOn(MutationObserver.prototype, 'disconnect')
  try {
    end()
    expect(frame.isConnected).toBe(false)
    expect(close).toHaveBeenCalledTimes(1)
    expect(disconnect).toHaveBeenCalledTimes(1)
    says({ type: FRAME_FAILED, message: 'late' }, frame.contentWindow)
    expect(failures).toEqual([])
  } finally {
    disconnect.mockRestore()
  }
})

test('stopping a worker engine disconnects its isolated frame observer', async () => {
  const { makeEngine } = mountedFrameEngine(async (id) => okResult(id))
  const engine = makeEngine()
  ends.push(() => engine.stop())
  const result = await engine.run({ code: '1' }, () => {})
  expect(result.value).toEqual({ json: 1 })
  const disconnect = spyOn(MutationObserver.prototype, 'disconnect')
  try {
    engine.stop()
    expect(disconnect).toHaveBeenCalledTimes(1)
  } finally {
    disconnect.mockRestore()
  }
})

test('a detached frame ignores messages with a null source', () => {
  const { frame, posted, says, failures } = started()
  frame.remove()
  expect(frame.contentWindow).toBeNull()
  says({ type: FRAME_FAILED, message: 'from-detached' }, null)
  says({ type: FRAME_READY }, null)
  expect(failures).toEqual([])
  expect(posted).toEqual([])
})

test('a frame that never reports ready fails fast as unable to start, not a run timeout', async () => {
  const channel = new MessageChannel()
  const close = spyOn(channel.port2, 'close')
  const failures: Array<string> = []
  const end = startIsolatedWorker(
    'the script',
    channel.port2,
    (message) => failures.push(message),
    20,
  )
  ends.push(end)
  const frame = [...document.querySelectorAll('iframe')].at(-1)!
  await Bun.sleep(60)
  expect(frame.isConnected).toBe(false)
  expect(close).toHaveBeenCalledTimes(1)
  expect(failures).toHaveLength(1)
  expect(failures[0]).toBe('the isolated frame did not become ready.')

  const answer = await answerPythonRequest(
    {
      runId: 'run',
      requestRef: 'ref-ready-timeout',
      operation: 'python.run',
      args: { code: '1', timeoutSeconds: 5 },
      expectedRevision: 0,
    },
    (request, timeoutMs) =>
      runInBrowser(request, timeoutMs, () =>
        workerEngine((script, port, onFailure) =>
          startIsolatedWorker(script, port, onFailure, 20),
        ),
      ),
  )
  expect(answer.outcome).toBe('failed')
  expect(answer.reason).toContain('the isolated frame did not become ready.')
  expect(answer.reason).not.toContain('hosted computation')
})

/** Starts a real isolated frame in the DOM and answers its ready handshake with a fake RPC worker. */
function mountedFrameEngine(
  onRun: (
    id: number,
    request: { code: string },
  ) => Promise<PythonWorkerMethods['python.run']['result']>,
) {
  let starts = 0
  const frames: Array<HTMLIFrameElement> = []
  const makeEngine = () =>
    workerEngine((script, port, onFailure) => {
      starts += 1
      const id = starts
      const end = startIsolatedWorker(script, port, onFailure)
      const frame = [...document.querySelectorAll('iframe')].at(-1)!
      frames.push(frame)
      frame.contentWindow!.postMessage = (
        _data: unknown,
        _origin?: string | WindowPostMessageOptions,
        transfer?: Transferable[],
      ) => {
        const transferred = transfer?.[0] as MessagePort | undefined
        if (!transferred) return
        const worker = rpcOver(transferred)
        serve<PythonWorkerMethods, 'python.run'>(
          worker,
          'python.run',
          ({ request }) => onRun(id, request),
        )
      }
      window.dispatchEvent(
        Object.assign(new Event('message'), {
          data: { type: FRAME_READY },
          source: frame.contentWindow,
        }),
      )
      return end
    })
  return { makeEngine, frames, starts: () => starts }
}

const okResult = (
  value: number,
): PythonWorkerMethods['python.run']['result'] => ({
  value: { json: value },
  figures: [],
  files: [],
  loaded: [],
  python: '3',
  pyodide: '314',
  loadMs: 1,
})

test('removing the frame between runs fails it immediately and the next run starts fresh', async () => {
  const { makeEngine, frames, starts } = mountedFrameEngine(async (id) =>
    okResult(id),
  )
  const first = await runInBrowser({ code: '1' }, 1000, makeEngine)
  expect(first.value).toEqual({ json: 1 })
  expect(starts()).toBe(1)

  frames[0]!.remove()
  await Bun.sleep(0)

  const second = await runInBrowser({ code: '2' }, 1000, makeEngine)
  expect(second.timedOut).toBeUndefined()
  expect(second.value).toEqual({ json: 2 })
  expect(starts()).toBe(2)
})

test('removing the frame during an active run ends the run immediately and the next run starts fresh', async () => {
  let activeStarted!: () => void
  const running = new Promise<void>((resolve) => (activeStarted = resolve))
  const { makeEngine, frames, starts } = mountedFrameEngine(async (id) => {
    if (id === 1) {
      activeStarted()
      return new Promise(() => {})
    }
    return okResult(id)
  })

  const first = runInBrowser({ code: 'sleep' }, 5000, makeEngine)
  await running
  frames[0]!.remove()
  await expect(first).rejects.toThrow('the isolated frame was removed.')

  const second = await runInBrowser({ code: '2' }, 1000, makeEngine)
  expect(second.timedOut).toBeUndefined()
  expect(second.value).toEqual({ json: 2 })
  expect(starts()).toBe(2)
})

test('replacing document.body ends the frame immediately and the next run starts fresh', async () => {
  let activeStarted!: () => void
  const running = new Promise<void>((resolve) => (activeStarted = resolve))
  const { makeEngine, starts } = mountedFrameEngine(async (id) => {
    if (id === 1) {
      activeStarted()
      return new Promise(() => {})
    }
    return okResult(id)
  })

  const first = runInBrowser({ code: 'sleep' }, 5000, makeEngine)
  await running
  document.body.replaceWith(document.createElement('body'))
  await expect(first).rejects.toThrow('the isolated frame was removed.')

  const second = await runInBrowser({ code: '2' }, 1000, makeEngine)
  expect(second.timedOut).toBeUndefined()
  expect(second.value).toEqual({ json: 2 })
  expect(starts()).toBe(2)
})

/** The frame's script, with its globals stood in. */
function frameScript() {
  let listen: (event: unknown) => void = () => {}
  const told: Array<unknown> = []
  const workers: Array<{ url: string; type?: string; sent: Array<unknown> }> =
    []
  const parent = { postMessage: (data: unknown) => told.push(data) }
  class FakeWorker {
    sent: Array<unknown> = []
    type?: string
    constructor(
      readonly url: string,
      options: { type?: string },
    ) {
      this.type = options.type
      workers.push(this)
    }
    postMessage(...args: Array<unknown>) {
      this.sent.push(args)
    }
  }
  new Function('addEventListener', 'parent', 'Worker', FRAME_SCRIPT)(
    (_: string, listener: typeof listen) => (listen = listener),
    parent,
    FakeWorker,
  )
  return { send: (event: unknown) => listen(event), told, workers, parent }
}

test('the frame starts one module worker from a data: URL, for its parent only', () => {
  const { send, told, workers, parent } = frameScript()
  expect(told).toEqual([{ type: FRAME_READY }])
  const data = { type: FRAME_START, script: 'run()' }
  send({ source: {}, data, ports: ['port'] })
  send({ source: parent, data, ports: [] })
  expect(workers).toEqual([])
  send({ source: parent, data, ports: ['port'] })
  send({ source: parent, data, ports: ['other'] })
  expect(workers).toHaveLength(1)
  const [worker] = workers
  expect(worker?.url).toBe('data:text/javascript;charset=utf-8,run()')
  expect(worker?.type).toBe('module')
  expect(worker?.sent).toEqual([[null, ['port']]])
})

test('a synchronous Worker error in the frame does not allow a second start', () => {
  let listen: (event: unknown) => void = () => {}
  const told: Array<unknown> = []
  let attempts = 0
  const parent = { postMessage: (data: unknown) => told.push(data) }
  class FailingWorker {
    constructor() {
      attempts += 1
      throw new Error('blocked')
    }
  }
  new Function('addEventListener', 'parent', 'Worker', FRAME_SCRIPT)(
    (_: string, listener: typeof listen) => (listen = listener),
    parent,
    FailingWorker,
  )
  const data = { type: FRAME_START, script: 'run()' }
  listen({ source: parent, data, ports: ['port-1'] })
  listen({ source: parent, data, ports: ['port-2'] })
  expect(attempts).toBe(1)
  expect(told).toEqual([
    { type: FRAME_READY },
    { type: FRAME_FAILED, message: 'blocked' },
  ])
})

/** An engine over a stand-in worker that answers on the port it is given. */
async function engineWith() {
  let ended = 0
  let engine!: ReturnType<typeof workerEngine>
  const ready = await new Promise<{
    worker: ReturnType<typeof rpcOver>
    fail: (message: string) => void
  }>((resolve) => {
    engine = workerEngine((_script, port, fail) => {
      resolve({ worker: rpcOver(port), fail })
      return () => {
        ended += 1
        port.close()
      }
    })
  })
  ends.push(() => engine.stop())
  return { engine, ...ready, ended: () => ended }
}

test('the page takes output from the worker, and only as text on a stream', async () => {
  const { engine, worker } = await engineWith()
  serve<PythonWorkerMethods, 'python.run'>(worker, 'python.run', () => {
    for (const params of [
      { stream: 'stdout', text: 'kept' },
      { stream: 'elsewhere', text: 'no' },
      { stream: 'stderr', text: { not: 'text' } },
      null,
    ])
      worker.notify('python.output', params, undefined)
    return Promise.resolve({
      figures: [],
      files: [],
      loaded: [],
      python: '3',
      pyodide: '314',
      loadMs: 1,
    })
  })
  const heard: Array<string> = []
  await engine.run({ code: '1' }, (stream, text) =>
    heard.push(`${stream} ${text}`),
  )
  expect(heard).toEqual(['stdout kept'])
})

test('the page serves the worker nothing else', async () => {
  const { worker } = await engineWith()
  await expect(
    worker.timeout(2000).request('python.run', {}, undefined),
  ).rejects.toThrow('Method not found')
})

test('a run waiting on a worker that fails or is stopped is rejected', async () => {
  const failing = await engineWith()
  const run = failing.engine.run({ code: '1' }, () => {})
  failing.fail('no module worker')
  await expect(run).rejects.toThrow(
    'The Python worker failed: no module worker',
  )
  expect(failing.ended()).toBe(1)

  const stopping = await engineWith()
  const other = stopping.engine.run({ code: '1' }, () => {})
  stopping.engine.stop()
  await expect(other).rejects.toThrow('The Python worker was stopped.')
  expect(stopping.ended()).toBe(1)
})

test('a worker failure before a run is remembered, cleaned up, and rejects later runs', async () => {
  const failing = await engineWith()
  failing.fail('crashed on start')
  expect(failing.ended()).toBe(1)
  expect(failing.engine.failed?.()).toBe(true)
  await expect(failing.engine.run({ code: '1' }, () => {})).rejects.toThrow(
    'The Python worker failed: crashed on start',
  )
})

test('a worker that fails between runs is cleaned up and the next run starts a fresh one', async () => {
  const failures: Array<(message: string) => void> = []
  let starts = 0
  let endsCount = 0
  const makeEngine = () =>
    workerEngine((_script, port, onFailure) => {
      starts += 1
      const id = starts
      failures.push(onFailure)
      const worker = rpcOver(port)
      serve<PythonWorkerMethods, 'python.run'>(worker, 'python.run', () =>
        Promise.resolve({
          value: { json: id },
          figures: [],
          files: [],
          loaded: [],
          python: '3',
          pyodide: '314',
          loadMs: 1,
        }),
      )
      return () => {
        endsCount += 1
        port.close()
      }
    })

  const first = await runInBrowser({ code: '1' }, 500, makeEngine)
  expect(first.value).toEqual({ json: 1 })
  expect(starts).toBe(1)

  // Worker fails while idle between runs.
  failures[0]!('worker exited')
  expect(endsCount).toBe(1)

  // Next run starts a fresh worker at once instead of timing out.
  const second = await runInBrowser({ code: '2' }, 500, makeEngine)
  expect(second.timedOut).toBeUndefined()
  expect(second.value).toEqual({ json: 2 })
  expect(starts).toBe(2)
})

test('an engine stopped before its code arrives starts no worker', async () => {
  let starts = 0
  const engine = workerEngine(() => {
    starts += 1
    return () => {}
  })
  engine.stop()
  await import('./python.worker.ts?bundled')
  await Bun.sleep(0)
  expect(starts).toBe(0)
})

test('a run queued before the worker code arrives runs once it starts', async () => {
  const engine = workerEngine((_script, port) => {
    const worker = rpcOver(port)
    serve<PythonWorkerMethods, 'python.run'>(worker, 'python.run', () =>
      Promise.resolve({
        value: { json: 7 },
        figures: [],
        files: [],
        loaded: [],
        python: '3',
        pyodide: '314',
        loadMs: 1,
      }),
    )
    return () => port.close()
  })
  ends.push(() => engine.stop())
  const result = await engine.run({ code: '3 + 4' }, () => {})
  expect(result.value).toEqual({ json: 7 })
})

test('bundledSource returns an empty stub for server builds without bundling the worker', async () => {
  const plugin = bundledSource()
  const load = plugin.load as (
    this: { environment?: { name: string } },
    id: string,
    options?: { ssr?: boolean },
  ) => Promise<string | undefined>
  const id = '\0theorem:bundled:/nonexistent/python.worker.ts?bundled'
  expect(await load.call({ environment: { name: 'ssr' } }, id)).toBe(
    'export default ""',
  )
  expect(
    await load.call({ environment: { name: 'client' } }, id, { ssr: true }),
  ).toBe('export default ""')
})
