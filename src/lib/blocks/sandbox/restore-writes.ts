// SOURCING: the frame bridge's JSON-RPC client (protocol.ts). While a new
// revision's fields are being restored, what its App writes in answer is held
// here, in the frame: the revision it replaces already wrote it when the person
// filled the field in. It is not sent, and not sent later.
import { isComputeReadOnly } from './protocol'
import type { Rpc } from './protocol'

const NOTE =
  "Not sent: the App was restoring the person's choices into a new revision."

/** A call that expects a result, held back. It is not reported as the App's error. */
export class DroppedByRestore extends Error {
  override name = 'DroppedByRestore'
}

const refused = () => Promise.reject(new DroppedByRestore(NOTE))

/**
 * What a held call answers in place of the page; undefined for a call that only
 * reads, which is sent. A write that returns nothing resolves; one that returns
 * a result answers as its method answers a refusal.
 */
function held(
  method: string,
  params: unknown,
): (() => Promise<unknown>) | undefined {
  switch (method) {
    case 'state.set':
    case 'state.delete':
    case 'files.write':
    case 'dossier.ask':
      return () => Promise.resolve(null)
    case 'frame.observe':
      return () => Promise.resolve({ accepted: false })
    case 'experiments.record':
      return () => Promise.resolve({ recorded: 0 })
    case 'db.call':
      return (params as { method?: unknown }).method === 'mutate'
        ? () =>
            Promise.resolve({
              ok: true,
              value: { txnId: 0, graphVersion: 0 },
            })
        : undefined
    case 'run.request':
      return () =>
        Promise.resolve({
          status: 'not-wired',
          target: (params as { target?: unknown }).target,
          message: NOTE,
        })
    case 'capability.invoke':
      return () =>
        Promise.resolve({
          ok: false,
          error: { code: 'restoring', message: NOTE },
        })
    case 'compute.call':
      return isComputeReadOnly((params as { request?: unknown }).request)
        ? undefined
        : refused
    case 'artifacts.record':
    case 'artifacts.result':
    case 'trace.recording':
      return refused
    default:
      return undefined
  }
}

/** Holds back the writes `rpc` would send while `restoring` says so. */
export function holdRestoreWrites(rpc: Rpc, restoring: () => boolean): void {
  const request = rpc.request.bind(rpc)
  rpc.request = ((method: string, params?: unknown, client?: undefined) => {
    const answer = restoring() ? held(method, params) : undefined
    return answer ? answer() : request(method, params, client)
  }) as Rpc['request']
}
