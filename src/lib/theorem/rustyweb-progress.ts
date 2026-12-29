import { findSearchRun, readSearchProgress, searchIssue } from './rustyweb'
import type { PreviewHit } from './rustyweb'

function nextLookup(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stopped = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stopped)
      resolve()
    }, 200)
    if (signal.aborted) stopped()
    else signal.addEventListener('abort', stopped, { once: true })
  })
}

async function locateRun(key: string, signal: AbortSignal) {
  // Admission and lookup can cross in flight. Only the temporary missing-run
  // response is retried. The synchronous run remains the final-result path.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    signal.throwIfAborted()
    try {
      return await findSearchRun(key, signal)
    } catch (error) {
      if (searchIssue(error) !== 'search_run_not_found') throw error
      await nextLookup(signal)
    }
  }
}

export async function followSearchProgress(
  key: string,
  signal: AbortSignal,
  onRun: (runId: string) => void,
  onPreview: (runId: string, hits: PreviewHit[]) => void,
) {
  const run = await locateRun(key, signal)
  signal.throwIfAborted()
  if (!run || run.status !== 'running') return
  onRun(run.run_id)
  let after:
    Awaited<ReturnType<typeof readSearchProgress>>['cursor'] | undefined
  for (;;) {
    const reply = await readSearchProgress(run.run_id, after, signal)
    signal.throwIfAborted()
    if (reply.status !== 'running') return
    for (const event of reply.events) {
      if (event.kind === 'batch') onPreview(run.run_id, event.hits)
    }
    after = reply.cursor
  }
}
