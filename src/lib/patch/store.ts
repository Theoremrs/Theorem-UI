// SOURCING: zustand (vanilla store + React binding, already the app's state library)
// over the patch protocol (types.ts) through one transport (api.ts). One store per
// open canvas. Edits show at once and reach the host one after another, each against
// the last revision the host confirmed; a stale revision reloads and reapplies. Runs
// are per node, several may be in flight, and each settling event lands on its node
// as it arrives.
import { TheoremError } from '@theoremharness/sdk'
import { createContext, useContext } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'
import { bootstrap, theorem } from '@/lib/theorem/client'
import { fetchSpill, NativeToolError } from '@/lib/theorem/native'
import { answerOf, PatchRefused, refusedAnswer, sendPatch } from './api'
import type { PatchTransport } from './api'
import { applyEdits, diffEdits, invertEdits } from './edit'
import type {
  Force,
  NodeRun,
  OperatorSpec,
  PatchEdit,
  PatchResponse,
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
  /** Stop polling and accepting work. Already admitted edits finish saving. */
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

/** Native CSRF is principal-bound. A queued edit must never retry as a different account. */
async function openCanvasTransport(
  isOpen: () => boolean,
): Promise<PatchTransport> {
  let session = await bootstrap()
  const owner = session.principalId
  const tenant = session.tenantId
  if (!owner || !tenant) throw new Error('Could not verify the canvas account.')
  return async (request) => {
    const key = crypto.randomUUID()
    const call = () =>
      theorem().tools.call(
        {
          name: 'patch',
          'X-CSRF-Token': session.csrfToken,
          'Idempotency-Key': key,
          body: request,
        },
        { maxRetries: 0 },
      )
    try {
      let envelope
      try {
        envelope = await call()
      } catch (error) {
        if (!(error instanceof TheoremError) || error.statusCode !== 403)
          throw error
        const fresh = await bootstrap(true)
        if (fresh.principalId !== owner || fresh.tenantId !== tenant)
          throw new Error(
            'The canvas account changed before the edit could be saved.',
          )
        if (request.action !== 'edit' && request.action !== 'get' && !isOpen())
          throw error
        session = fresh
        envelope = await call()
      }
      const structured =
        'structuredContent' in envelope ? envelope.structuredContent : undefined
      const result = (envelope.result ?? structured) as
        Record<string, unknown> | undefined
      if (
        envelope.ok === false ||
        ('isError' in envelope && envelope.isError === true)
      )
        throw new NativeToolError(
          'patch',
          'Canvas request refused',
          undefined,
          result,
        )
      if (result?.spilled === true && typeof result.fetch_handle === 'string')
        return (await fetchSpill(result.fetch_handle)) as PatchResponse
      return result as unknown as PatchResponse
    } catch (error) {
      const failure =
        error instanceof TheoremError &&
        typeof error.body === 'object' &&
        error.body &&
        'refusal' in error.body
          ? new NativeToolError(
              'patch',
              'Canvas request refused',
              undefined,
              error.body,
            )
          : error
      const refusal = refusedAnswer(failure)
      if (refusal) return refusal
      throw error
    }
  }
}

export function createPatchStore(options: PatchStoreOptions = {}): PatchStore {
  const send = options.send ?? sendPatch
  const pollMs = options.pollMs ?? 400
  let inflight = false
  let disposed = false
  let generation = 0
  let canvasTransport = send
  const current = (opened: number) => !disposed && opened === generation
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
      if (inflight) return
      const { pending, patchId, confirmed } = get()
      const edits = pending[0]
      if (!edits || !patchId || !confirmed) return wakeIdle()
      inflight = true
      try {
        let answer = await canvasTransport({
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
            await canvasTransport({ action: 'get', patch_id: patchId }),
            'patch',
          )
          set({ confirmed: fresh.view })
          answer = await canvasTransport({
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

    async function refresh(opened: number) {
      const { patchId } = get()
      if (!patchId || inflight || get().pending.length > 0) return
      const revision = get().confirmed?.revision
      try {
        const fresh = answerOf(
          await canvasTransport({ action: 'get', patch_id: patchId }),
          'patch',
        )
        // An edit may have started while the answer was on its way.
        if (
          !current(opened) ||
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          inflight ||
          get().pending.length > 0 ||
          get().confirmed?.revision !== revision
        )
          return
        adopt(fresh.view)
      } catch (error) {
        if (current(opened)) set({ error: describe(error) })
      }
    }

    async function poll(runId: string, opened: number) {
      if (!current(opened)) return
      const track = get().runs[runId]
      if (!track || track.done) return settleRun(runId)
      try {
        const run = answerOf(
          await canvasTransport({
            action: 'run_status',
            run_id: runId,
            after_seq: track.lastSeq,
          }),
          'run',
        ).run
        if (!current(opened)) return
        merge(run)
        if (run.done) {
          await refresh(opened)
          return settleRun(runId)
        }
      } catch (error) {
        if (!current(opened)) return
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
        void poll(runId, opened)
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
        get().dispose()
        disposed = false
        const opened = generation
        set({ loading: true, error: undefined })
        await get().settled()
        if (!current(opened)) return
        set({
          patchId,
          view: undefined,
          confirmed: undefined,
          undoStack: [],
          redoStack: [],
          lastRun: {},
        })
        try {
          const transport =
            options.send ?? (await openCanvasTransport(() => current(opened)))
          if (!current(opened)) return
          const view = answerOf(
            await transport({ action: 'get', patch_id: patchId }),
            'patch',
          ).view
          if (!current(opened)) return
          canvasTransport = transport
          adopt(view)
          set({ loading: false })
        } catch (error) {
          if (current(opened)) set({ loading: false, error: describe(error) })
        }
      },

      async share(on) {
        const opened = generation
        const patchId = get().patchId
        if (!patchId || disposed || get().loading || !get().confirmed) return
        try {
          // Saved edits first, so sharing never races a change still on its way.
          await get().settled()
          if (!current(opened)) return
          const view = answerOf(
            await canvasTransport({
              action: on ? 'publish' : 'unpublish',
              patch_id: patchId,
            }),
            'patch',
          ).view
          if (!current(opened)) return
          if (view.revision >= (get().confirmed?.revision ?? 0)) adopt(view)
          await get().loadCatalog()
        } catch (error) {
          if (current(opened)) set({ error: describe(error) })
        }
      },

      async loadCatalog() {
        if (disposed) return
        const opened = generation
        try {
          const catalog = answerOf(
            await send({ action: 'catalog' }),
            'catalog',
          ).operators
          if (current(opened)) set({ catalog })
        } catch (error) {
          if (current(opened)) set({ error: describe(error) })
        }
      },

      edit(edits, { record = true } = {}) {
        const { view } = get()
        if (disposed || get().loading || !view || edits.length === 0) return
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
        if (disposed || get().loading) return
        const action = get().undoStack.at(-1)
        if (!action) return
        set((state) => ({
          undoStack: state.undoStack.slice(0, -1),
          redoStack: [...state.redoStack, action],
        }))
        get().edit(action.backward, { record: false })
      },

      redo() {
        if (disposed || get().loading) return
        const action = get().redoStack.at(-1)
        if (!action) return
        set((state) => ({
          redoStack: state.redoStack.slice(0, -1),
          undoStack: [...state.undoStack, action],
        }))
        get().edit(action.forward, { record: false })
      },

      async run(nodeId, force = 'none') {
        const opened = generation
        const { patchId } = get()
        if (!patchId || disposed || get().loading || !get().confirmed)
          return undefined
        // A run computes what the host holds, so it waits for edits to land first.
        await get().settled()
        if (!current(opened)) return undefined
        try {
          const run = answerOf(
            await canvasTransport({
              action: 'run',
              patch_id: patchId,
              target: { target: 'node', node_id: nodeId },
              force,
            }),
            'run',
          ).run
          if (!current(opened)) return undefined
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
            await refresh(opened)
            settleRun(run.run_id)
          } else {
            const timer = setTimeout(() => {
              timers.delete(timer)
              void poll(run.run_id, opened)
            }, pollMs)
            timers.add(timer)
          }
          return run.run_id
        } catch (error) {
          if (current(opened)) set({ error: describe(error) })
          return undefined
        }
      },

      async cancel(nodeId) {
        if (disposed || get().loading) return
        const opened = generation
        const runId =
          get().running[nodeId] ??
          Object.values(get().runs).find(
            (track) => track.nodeId === nodeId && !track.done,
          )?.runId
        if (!runId) return
        try {
          const run = answerOf(
            await canvasTransport({ action: 'cancel', run_id: runId }),
            'run',
          ).run
          if (current(opened)) merge(run)
        } catch (error) {
          if (current(opened)) set({ error: describe(error) })
        }
      },

      settled() {
        if (!inflight && get().pending.length === 0) return Promise.resolve()
        return new Promise<void>((resolve) => idleWaiters.push(resolve))
      },

      async adoptRemote() {
        const opened = generation
        const { patchId } = get()
        if (!patchId || disposed || get().loading || !get().confirmed) return
        // The person's own changes land first, so the difference is only the other's.
        await get().settled()
        if (!current(opened)) return
        const before = get().confirmed
        try {
          const fresh = answerOf(
            await canvasTransport({ action: 'get', patch_id: patchId }),
            'patch',
          ).view
          // A change the person started meanwhile is reconciled when it is sent.

          if (
            !current(opened) ||
            inflight ||
            get().pending.length > 0 ||
            get().confirmed?.revision !== before?.revision
          )
            return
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
          if (current(opened)) set({ error: describe(error) })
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
        generation += 1
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
        for (const runId of runWaiters.keys()) settleRun(runId)
        set({ runs: {}, running: {} })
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
