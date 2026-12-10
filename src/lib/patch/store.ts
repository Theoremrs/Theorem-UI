// SOURCING: zustand (vanilla store + React binding, already the app's state library)
// over the patch protocol (types.ts) through one transport (api.ts). One store per
// open canvas. Edits show at once and reach the host one after another, each against
// the last revision the host confirmed; a stale revision reloads and reapplies. Runs
// are per node, several may be in flight, and each settling event lands on its node
// as it arrives.
import { createContext, useContext } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'
import { answerOf, PatchRefused, sendPatch } from './api'
import type { PatchTransport } from './api'
import { applyEdits, diffEdits, invertEdits } from './edit'
import type {
  Force,
  NodeRun,
  OperatorSpec,
  PatchEdit,
  PatchView,
  RunView,
} from './types'
import { produced, REFUSAL } from './types'

type Action = { forward: Array<PatchEdit>; backward: Array<PatchEdit> }

export type RunTrack = {
  runId: string
  /** The node the run was asked for. */
  nodeId: string
  lastSeq: number
  done: boolean
}

export type PatchState = {
  patchId?: string
  /** What is drawn: the host's last view with unconfirmed edits applied. */
  view?: PatchView
  /** The host's last answer. */
  confirmed?: PatchView
  pending: Array<Array<PatchEdit>>
  catalog: Array<OperatorSpec>
  runs: Record<string, RunTrack>
  /** Nodes started and not yet settled, with the run they belong to. */
  running: Record<string, string>
  /** Each node's latest settled result from a run in this session. */
  lastRun: Record<string, NodeRun>
  undoStack: Array<Action>
  redoStack: Array<Action>
  error?: string
  loading: boolean

  load: (patchId: string) => Promise<void>
  loadCatalog: () => Promise<void>
  /** Apply edits now and send them. One call is one undo step. */
  edit: (edits: Array<PatchEdit>, options?: { record?: boolean }) => void
  undo: () => void
  redo: () => void
  /** Run one node and what it needs. Returns the run id. */
  run: (nodeId: string, force?: Force) => Promise<string | undefined>
  cancel: (nodeId: string) => Promise<void>
  /** Resolves when every edit has been answered. */
  settled: () => Promise<void>
  /**
   * Take what the host holds now, after something else changed the canvas (the
   * assistant, from the conversation). What changed becomes one undo step.
   */
  adoptRemote: () => Promise<void>
  /** Resolves when a run is done (or no longer known). */
  runDone: (runId: string) => Promise<void>
  /** Offer this canvas as a node in every canvas's list, or stop offering it. */
  share: (on: boolean) => Promise<void>
  /** Specs for an operator: the view's, else the catalog's. */
  specFor: (op: string) => OperatorSpec | undefined
  clearError: () => void
  /** Stop polling and sending. Opening a canvas with `load` starts it again. */
  dispose: () => void
}

export type PatchStore = StoreApi<PatchState>

export type PatchStoreOptions = {
  send?: PatchTransport
  /** Milliseconds between run polls. */
  pollMs?: number
}

const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export function createPatchStore(options: PatchStoreOptions = {}): PatchStore {
  const send = options.send ?? sendPatch
  const pollMs = options.pollMs ?? 400
  let inflight = false
  let disposed = false
  const idleWaiters: Array<() => void> = []
  const runWaiters = new Map<string, Array<() => void>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const store = createStore<PatchState>()((set, get) => {
    /** Draw the confirmed view with the edits still waiting on top. */
    function redraw(
      confirmed: PatchView,
      pending: Array<Array<PatchEdit>>,
    ): PatchView {
      let patch = confirmed.patch
      for (const edits of pending) {
        try {
          patch = applyEdits(patch, edits)
        } catch {
          // An edit that no longer applies is dropped when it is sent.
        }
      }
      return { ...confirmed, patch }
    }

    /** Keep run results the host's status does not contradict. */
    function adopt(view: PatchView) {
      const lastRun = { ...get().lastRun }
      for (const [nodeId, run] of Object.entries(lastRun)) {
        const status = view.status[nodeId]
        if (!status) delete lastRun[nodeId]
        else if (produced(run.state) && status.freshness !== 'current')
          delete lastRun[nodeId]
        else if (!produced(run.state) && status.freshness === 'current')
          delete lastRun[nodeId]
      }
      set({ confirmed: view, view: redraw(view, get().pending), lastRun })
    }

    function wakeIdle() {
      if (inflight || get().pending.length > 0) return
      for (const resolve of idleWaiters.splice(0)) resolve()
    }

    async function pump(): Promise<void> {
      if (inflight || disposed) return
      const { pending, patchId, confirmed } = get()
      const edits = pending[0]
      if (!edits || !patchId || !confirmed) return wakeIdle()
      inflight = true
      try {
        let answer = await send({
          action: 'edit',
          patch_id: patchId,
          edits,
          base_revision: confirmed.revision,
        })
        if (
          answer.result === 'refused' &&
          answer.code === REFUSAL.staleRevision
        ) {
          // Someone else changed the canvas: take theirs, then reapply ours on top.
          const fresh = answerOf(
            await send({ action: 'get', patch_id: patchId }),
            'patch',
          )
          set({ confirmed: fresh.view })
          answer = await send({
            action: 'edit',
            patch_id: patchId,
            edits,
            base_revision: fresh.view.revision,
          })
        }
        const view = answerOf(answer, 'patch').view
        set({ pending: get().pending.slice(1) })
        adopt(view)
      } catch (error) {
        const rest = get().pending.slice(1)
        const base = get().confirmed
        set({
          pending: rest,
          error:
            error instanceof PatchRefused && error.code === REFUSAL.invalidEdit
              ? 'That change could not be made. The canvas was refreshed.'
              : describe(error),
          ...(base ? { view: redraw(base, rest) } : {}),
        })
      } finally {
        inflight = false
      }
      void pump()
    }

    function settleRun(runId: string) {
      for (const resolve of runWaiters.get(runId) ?? []) resolve()
      runWaiters.delete(runId)
    }

    /** Fold a run's new events into node status, as they arrive. */
    function merge(run: RunView) {
      const state = get()
      const track = state.runs[run.run_id]
      if (!track) return
      const running = { ...state.running }
      const lastRun = { ...state.lastRun }
      let view = state.view
      let confirmed = state.confirmed
      for (const event of run.events) {
        if (event.seq <= track.lastSeq) continue
        if (event.phase === 'started' || event.phase === 'progress') {
          running[event.node_id] = run.run_id
        }
        const settled = event.settled
        if (!settled) continue
        if (running[settled.node_id] === run.run_id)
          delete running[settled.node_id]
        lastRun[settled.node_id] = settled
        if (produced(settled.state)) {
          const status = {
            freshness: 'current' as const,
            outputs: settled.outputs ?? {},
            ...(settled.key ? { key: settled.key } : {}),
          }
          if (view)
            view = {
              ...view,
              status: { ...view.status, [settled.node_id]: status },
            }
          if (confirmed)
            confirmed = {
              ...confirmed,
              status: { ...confirmed.status, [settled.node_id]: status },
            }
        }
      }
      if (run.done) {
        for (const [nodeId, owner] of Object.entries(running))
          if (owner === run.run_id) delete running[nodeId]
      }
      set({
        running,
        lastRun,
        view,
        confirmed,
        runs: {
          ...state.runs,
          [run.run_id]: {
            ...track,
            lastSeq: Math.max(track.lastSeq, run.last_seq),
            done: run.done,
          },
        },
      })
    }

    async function refresh() {
      const { patchId } = get()
      if (!patchId || inflight || get().pending.length > 0) return
      try {
        const fresh = answerOf(
          await send({ action: 'get', patch_id: patchId }),
          'patch',
        )
        // An edit may have started while the answer was on its way.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (inflight || get().pending.length > 0) return
        adopt(fresh.view)
      } catch (error) {
        set({ error: describe(error) })
      }
    }

    async function poll(runId: string) {
      if (disposed) return
      const track = get().runs[runId]
      if (!track || track.done) return settleRun(runId)
      try {
        const run = answerOf(
          await send({
            action: 'run_status',
            run_id: runId,
            after_seq: track.lastSeq,
          }),
          'run',
        ).run
        merge(run)
        if (run.done) {
          await refresh()
          return settleRun(runId)
        }
      } catch (error) {
        const runs = { ...get().runs }
        delete runs[runId]
        const running = Object.fromEntries(
          Object.entries(get().running).filter(([, owner]) => owner !== runId),
        )
        set({ runs, running, error: describe(error) })
        return settleRun(runId)
      }
      const timer = setTimeout(() => {
        timers.delete(timer)
        void poll(runId)
      }, pollMs)
      timers.add(timer)
    }

    return {
      pending: [],
      catalog: [],
      runs: {},
      running: {},
      lastRun: {},
      undoStack: [],
      redoStack: [],
      loading: false,

      async load(patchId) {
        // Opening a canvas brings a store that was let go back to work. A surface
        // lets go in an effect cleanup and opens again in the replayed effect, with
        // this same store, so letting go cannot be final.
        disposed = false
        set({ patchId, loading: true, error: undefined })
        try {
          const view = answerOf(
            await send({ action: 'get', patch_id: patchId }),
            'patch',
          ).view
          set({
            loading: false,
            pending: [],
            undoStack: [],
            redoStack: [],
            lastRun: {},
            running: {},
          })
          adopt(view)
        } catch (error) {
          set({ loading: false, error: describe(error) })
        }
      },

      async share(on) {
        const patchId = get().patchId
        if (!patchId) return
        try {
          // Saved edits first, so sharing never races a change still on its way.
          await get().settled()
          const view = answerOf(
            await send({
              action: on ? 'publish' : 'unpublish',
              patch_id: patchId,
            }),
            'patch',
          ).view
          adopt(view)
          await get().loadCatalog()
        } catch (error) {
          set({ error: describe(error) })
        }
      },

      async loadCatalog() {
        try {
          const catalog = answerOf(
            await send({ action: 'catalog' }),
            'catalog',
          ).operators
          set({ catalog })
        } catch (error) {
          set({ error: describe(error) })
        }
      },

      edit(edits, { record = true } = {}) {
        const { view } = get()
        if (!view || edits.length === 0) return
        let next
        let backward: Array<PatchEdit>
        try {
          backward = invertEdits(view.patch, edits)
          next = applyEdits(view.patch, edits)
        } catch (error) {
          set({ error: describe(error) })
          return
        }
        set((state) => ({
          view: { ...view, patch: next },
          pending: [...state.pending, edits],
          ...(record
            ? {
                undoStack: [...state.undoStack, { forward: edits, backward }],
                redoStack: [],
              }
            : {}),
        }))
        void pump()
      },

      undo() {
        const action = get().undoStack.at(-1)
        if (!action) return
        set((state) => ({
          undoStack: state.undoStack.slice(0, -1),
          redoStack: [...state.redoStack, action],
        }))
        get().edit(action.backward, { record: false })
      },

      redo() {
        const action = get().redoStack.at(-1)
        if (!action) return
        set((state) => ({
          redoStack: state.redoStack.slice(0, -1),
          undoStack: [...state.undoStack, action],
        }))
        get().edit(action.forward, { record: false })
      },

      async run(nodeId, force = 'none') {
        const { patchId } = get()
        if (!patchId) return undefined
        // A run computes what the host holds, so it waits for edits to land first.
        await get().settled()
        try {
          const run = answerOf(
            await send({
              action: 'run',
              patch_id: patchId,
              target: { target: 'node', node_id: nodeId },
              force,
            }),
            'run',
          ).run
          set((state) => ({
            runs: {
              ...state.runs,
              [run.run_id]: {
                runId: run.run_id,
                nodeId,
                lastSeq: 0,
                done: false,
              },
            },
            running: { ...state.running, [nodeId]: run.run_id },
          }))
          merge(run)
          if (run.done) {
            await refresh()
            settleRun(run.run_id)
          } else {
            const timer = setTimeout(() => {
              timers.delete(timer)
              void poll(run.run_id)
            }, pollMs)
            timers.add(timer)
          }
          return run.run_id
        } catch (error) {
          set({ error: describe(error) })
          return undefined
        }
      },

      async cancel(nodeId) {
        const runId =
          get().running[nodeId] ??
          Object.values(get().runs).find(
            (track) => track.nodeId === nodeId && !track.done,
          )?.runId
        if (!runId) return
        try {
          merge(
            answerOf(await send({ action: 'cancel', run_id: runId }), 'run')
              .run,
          )
        } catch (error) {
          set({ error: describe(error) })
        }
      },

      settled() {
        if (!inflight && get().pending.length === 0) return Promise.resolve()
        return new Promise<void>((resolve) => idleWaiters.push(resolve))
      },

      async adoptRemote() {
        const { patchId } = get()
        if (!patchId || disposed) return
        // The person's own changes land first, so the difference is only the other's.
        await get().settled()
        const before = get().confirmed
        try {
          const fresh = answerOf(
            await send({ action: 'get', patch_id: patchId }),
            'patch',
          ).view
          // A change the person started meanwhile is reconciled when it is sent.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (inflight || get().pending.length > 0 || disposed) return
          const forward =
            before && before.revision !== fresh.revision
              ? diffEdits(before.patch, fresh.patch)
              : []
          adopt(fresh)
          if (before && forward.length > 0) {
            const backward = invertEdits(before.patch, forward)
            set((state) => ({
              undoStack: [...state.undoStack, { forward, backward }],
              redoStack: [],
            }))
          }
        } catch (error) {
          set({ error: describe(error) })
        }
      },

      runDone(runId) {
        const track = get().runs[runId]
        if (!track || track.done) return Promise.resolve()
        return new Promise<void>((resolve) => {
          runWaiters.set(runId, [...(runWaiters.get(runId) ?? []), resolve])
        })
      },

      specFor(op) {
        return (
          get().view?.specs[op] ?? get().catalog.find((spec) => spec.id === op)
        )
      },

      clearError() {
        set({ error: undefined })
      },

      dispose() {
        disposed = true
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
      },
    }
  })
  return store
}

export const PatchStoreContext = createContext<PatchStore | null>(null)

export function usePatch<T>(select: (state: PatchState) => T): T {
  const store = useContext(PatchStoreContext)
  if (!store) throw new Error('usePatch needs a PatchStoreContext')
  return useStore(store, select)
}

export function usePatchStore(): PatchStore {
  const store = useContext(PatchStoreContext)
  if (!store) throw new Error('usePatchStore needs a PatchStoreContext')
  return store
}
