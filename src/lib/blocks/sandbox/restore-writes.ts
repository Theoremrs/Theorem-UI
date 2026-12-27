// SOURCING: the frame bridge's JSON-RPC client (protocol.ts). While a new
// revision's fields are being restored, what its App writes in answer is held
// here, in the frame: the revision it replaces already wrote it when the person
// filled the field in. It is not sent, and not sent later.
import { isComputeReadOnly } from './protocol'
import type { Rpc } from './protocol'

const NOTE =
  "Not sent: the App was restoring the person's choices into a new revision."

/** A call held back during a restore. It is not reported as the App's error. */
export class DroppedByRestore extends Error {
  override name = 'DroppedByRestore'
}

export interface RestoreWriteGate {
  restoring: () => boolean
  /**
   * Whether a persistence write during a restore may go out because the old
   * revision never stored what was typed into a restored field.
   */
  allowUnsaved?: (params: unknown) => boolean
  /** Waits until a standby replacement has taken over, if it has not yet. */
  whenActive?: () => Promise<void> | undefined
  /** Notes that a persistence write was sent to the page. */
  notedWrite?: (fromRestore: boolean) => void
}

const refused = () => Promise.reject(new DroppedByRestore(NOTE))

/** Persistence calls that store what a person typed in a field. */
function isPersistenceWrite(method: string, params: unknown): boolean {
  switch (method) {
    case 'state.set':
    case 'state.delete':
    case 'files.write':
      return true
    case 'db.call':
      return (params as { method?: unknown }).method === 'mutate'
    default:
      return false
  }
}

/**
 * What a held call answers in place of the page; undefined for a call that only
 * reads, which is sent. A dropped write never answers as if it succeeded.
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
    case 'artifacts.record':
    case 'artifacts.result':
    case 'trace.recording':
      return refused
    case 'db.call':
      return (params as { method?: unknown }).method === 'mutate'
        ? refused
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
    default:
      return undefined
  }
}

/** Holds back the writes `rpc` would send while `gate` says so. */
export function holdRestoreWrites(
  rpc: Rpc,
  gate: (() => boolean) | RestoreWriteGate,
): void {
  const policy: RestoreWriteGate =
    typeof gate === 'function' ? { restoring: gate } : gate
  const request = rpc.request.bind(rpc)
  rpc.request = ((method: string, params?: unknown, client?: undefined) => {
    const answer = held(method, params)
    if (!answer) return request(method, params, client)
    const persists = isPersistenceWrite(method, params)
    if (!policy.restoring()) {
      if (persists) policy.notedWrite?.(false)
      return request(method, params, client)
    }
    if (!persists || !policy.allowUnsaved?.(params)) return answer()
    const send = () => {
      if (policy.restoring() && !policy.allowUnsaved?.(params)) return answer()
      policy.notedWrite?.(true)
      return request(method, params, client)
    }
    const wait = policy.whenActive?.()
    return wait ? wait.then(send) : send()
  }) as Rpc['request']
}
