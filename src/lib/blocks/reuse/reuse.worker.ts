// SOURCING: a module Web Worker around quickjs-runner. The page ends the
// worker to stop a run, so a block can never hold the page's thread.
import { executeQuickJsFunction } from './quickjs-runner'
import type { LeafTask } from './sandbox'

addEventListener(
  'message',
  (event: MessageEvent<{ id: number; task: LeafTask }>) => {
    const { id, task } = event.data
    void executeQuickJsFunction(task).then(
      (result) => postMessage({ id, result }),
      (error: unknown) =>
        postMessage({
          id,
          result: {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
        }),
    )
  },
)
