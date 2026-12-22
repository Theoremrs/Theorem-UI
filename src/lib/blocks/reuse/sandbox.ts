// SOURCING: the browser's Web Worker, as lib/python/runner.ts uses it, ended
// to stop a run. One worker serves one run of a block, nested members and all,
// under one deadline for the whole run.
import wasmUrl from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import type { executeQuickJsFunction, QuickJsRunResult } from './quickjs-runner'
import { ReuseRefusalError } from './types'

export type LeafTask = Parameters<typeof executeQuickJsFunction>[0]
export type LeafRunner = (task: LeafTask) => Promise<QuickJsRunResult>

export const RUN_DEADLINE_MS = 5000

export interface SandboxRun {
  readonly run: LeafRunner
  readonly dispose: () => void
}

const cancelled = () =>
  new ReuseRefusalError(
    'cancelled_or_stale_epoch',
    'The run was cancelled before it finished.',
  )

export function createSandboxRun(
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): SandboxRun {
  const timeoutMs = options.timeoutMs ?? RUN_DEADLINE_MS
  const deadline = Date.now() + timeoutMs
  if (typeof Worker === 'undefined')
    throw new ReuseRefusalError(
      'reuse_runtime_unavailable',
      'This browser cannot run blocks: it has no Web Workers.',
    )
  const worker = new Worker(new URL('./reuse.worker.ts', import.meta.url), {
    type: 'module',
    name: 'theorem-block',
  })
  let next = 0
  let stopped: ReuseRefusalError | undefined
  const waiting = new Map<
    number,
    {
      resolve: (result: QuickJsRunResult) => void
      reject: (error: ReuseRefusalError) => void
    }
  >()
  const stop = (error: ReuseRefusalError) => {
    if (stopped) return
    stopped = error
    worker.terminate()
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    for (const call of waiting.values()) call.reject(error)
    waiting.clear()
  }
  const abort = () => stop(cancelled())
  const timer = setTimeout(
    () =>
      stop(
        new ReuseRefusalError(
          'resource_limit_exceeded',
          `The run took longer than ${timeoutMs / 1000} seconds and was stopped.`,
          { limitKind: 'timeout' },
        ),
      ),
    timeoutMs,
  )
  options.signal?.addEventListener('abort', abort)
  if (options.signal?.aborted) abort()
  worker.addEventListener('message', (event: MessageEvent) => {
    const { id, result } = event.data as {
      id: number
      result: QuickJsRunResult
    }
    waiting.get(id)?.resolve(result)
    waiting.delete(id)
  })
  worker.addEventListener('error', (event) => {
    event.preventDefault()
    stop(
      new ReuseRefusalError(
        'reuse_runtime_unavailable',
        `The block worker failed: ${event.message || 'it could not be loaded.'}`,
      ),
    )
  })
  return {
    run: (task) =>
      new Promise((resolve, reject) => {
        if (stopped) return reject(stopped)
        const id = ++next
        waiting.set(id, { resolve, reject })
        worker.postMessage({
          id,
          task: {
            ...task,
            options: {
              ...task.options,
              timeoutMs: Math.max(1, deadline - Date.now()),
              // Bun has no Vite asset server and finds the .wasm itself.
              ...('Bun' in globalThis ? {} : { wasmLocation: wasmUrl }),
            },
          },
        })
      }),
    dispose: () => stop(cancelled()),
  }
}
