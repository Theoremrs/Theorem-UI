// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   packages/client-runtime/src/state/vcsCommandScheduler.ts → serial commands per checkout
// Departure: upstream keys on [environmentId, cwd]; Theorem keys on the canonical target
// (authority, tenant, principal, environment, workspace, repository), so the same folder
// on two hosts is two queues. The owner's per-checkout lock still decides; this keeps one
// phone from racing itself and gives the screens an honest "in progress" state.

export type CheckoutScheduler = {
  /** Runs `task` after every earlier task for the same key has settled. */
  run<T>(key: string, label: string, task: () => Promise<T>): Promise<T>
  /** The label of the task running for `key`, or null. */
  running(key: string): string | null
  subscribe(listener: () => void): () => void
}

export function createCheckoutScheduler(): CheckoutScheduler {
  const tails = new Map<string, Promise<unknown>>()
  const labels = new Map<string, string[]>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())
  return {
    run(key, label, task) {
      const queue = labels.get(key) ?? []
      queue.push(label)
      labels.set(key, queue)
      notify()
      const previous = tails.get(key) ?? Promise.resolve()
      const result = previous.then(task, task)
      const settled = result.then(
        () => undefined,
        () => undefined,
      )
      tails.set(key, settled)
      void settled.then(() => {
        queue.shift()
        if (queue.length === 0) labels.delete(key)
        if (tails.get(key) === settled) tails.delete(key)
        notify()
      })
      return result
    },
    running: (key) => labels.get(key)?.[0] ?? null,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const gitScheduler = createCheckoutScheduler()
