// SOURCING: zustand (vanilla store + React binding, already the app's state library)
// over the patch protocol (types.ts) through one transport (api.ts). One store per
// open canvas. Edits show at once and reach the host one after another, each against
// the last revision the host confirmed; a stale revision reloads and reapplies. Runs
// are per node, several may be in flight, and each settling event lands on its node
// as it arrives.
import { TheoremError, TheoremTimeoutError } from '@theoremharness/sdk'
import { createContext, useContext } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'
import { answerOf, bindPatchTransport, PatchRefused, sendPatch } from './api'
import type { OpenPatchTransport, PatchAuthority, PatchTransport } from './api'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { applyEdits, diffEdits, invertEdits } from './edit'
import {
  MAX_HISTORY_PER_NODE,
  readRunMemory,
  writeRunMemory,
} from './run-memory'
import type { RunMemoryOwner } from './run-memory'
import type {
  Force,
  Item,
  NodeRun,
  NodeStatus,
  OperatorSpec,
  Outputs,
  Patch,
  PatchEdit,
  PatchView,
  PendingProgramRun,
  RunView,
} from './types'
import {
  isLiveProgramRun,
  produced,
  readPendingProgramRun,
  REFUSAL,
} from './types'

type Action = { forward: Array<PatchEdit>; backward: Array<PatchEdit> }

export type RunTrack = {
  runId: string
  /** The node the run was asked for. */
  nodeId: string
  lastSeq: number
  done: boolean
}

export type OutputHistoryEntry = {
  id: string
  createdAt: number
  modelId?: string
  summary?: string
  items: Array<Item>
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
  /** Custody-governed media program runs pending approval, active, or parked per patch node. */
  pendingPrograms: Record<string, PendingProgramRun>
  /** Why a finished run's picture could not be filed on its block, by node. */
  adoptErrors: Record<string, string>
  /**
   * Whether the failure in `adoptErrors` may pass: the host or the network failed (true), as
   * against the host refusing this adoption outright (false, so asking again changes nothing).
   */
  adoptRetryable: Record<string, boolean>
  /** Why a run a grant already covered could not be started, by node. */
  startErrors: Record<string, string>
  /** Which opening of a canvas this is: what began under an earlier one is not this canvas's. */
  epoch: number
  /**
   * Starts under way, by node: Approve and run, Grant & start, or an auto-start, from its press
   * until it settles. A block with one has a run going, though no run exists yet to show.
   */
  starting: Record<string, number>
  /** The runs whose made pictures were kept on the canvas (`node:run`): kept once, not again. */
  keptRuns: Record<string, true>
  /** Up to 8 recent output snapshots per node across runs/model switches. */
  outputHistory: Record<string, Array<OutputHistoryEntry>>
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
  /** Record, update, or clear a custody-governed pending program run for a node. */
  setPendingProgram: (
    nodeId: string,
    pending: PendingProgramRun | undefined,
  ) => void
  /** Say why a granted request could not start by itself (or clear it). */
  setStartError: (nodeId: string, message: string | undefined) => void
  /**
   * Claim the pictures a run made, once. True the first time, false for any press after, from
   * whichever card it comes: the caller adds them to the canvas only when it is true.
   */
  claimKept: (nodeId: string, runId: string) => boolean
  /** A start (approve, grant, auto-start) begins or ends for this block. Counted, so they nest. */
  beginStart: (nodeId: string) => number
  /** Ends the start `beginStart` gave this token for. Counts once, and not at all after a canvas switch. */
  endStart: (token: number) => void
  isStarting: (nodeId: string) => boolean
  /**
   * Give up a pending run that finished without a picture: forget it and say so.
   * Nothing is left to collect.
   */
  abandonProgramRun: (nodeId: string, message: string) => void
  /**
   * Adopt a finished `program_run` back into the patch node's output cache and continue
   * downstream. Asking again for a run already being adopted returns that same promise.
   */
  adoptProgramRun: (
    nodeId: string,
    programRunId: string,
    programNodeId?: string,
  ) => Promise<PatchView | undefined>
  /** Resolves when every edit has been answered. */
  settled: () => Promise<void>
  /** Wait for admitted edits and reject if any were refused. */
  waitForSave: () => Promise<void>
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
  /** Automatically re-evaluate cheap deterministic (`effect: 'pure'`) downstream blocks after edits. */
  autoEvalPure?: boolean
}

function outputItemsFrom(outputs: Outputs | undefined): Array<Item> {
  if (!outputs) return []
  const first = Object.values(outputs).find((bundle) => bundle.length > 0)
  return first ? structuredClone(first) : []
}

function appendHistory(
  history: Record<string, Array<OutputHistoryEntry>>,
  nodeId: string,
  items: Array<Item>,
  modelId?: string,
): Record<string, Array<OutputHistoryEntry>> {
  if (items.length === 0) return history
  const existing = history[nodeId] ?? []
  const sig = JSON.stringify(items)
  if (existing[0] && JSON.stringify(existing[0].items) === sig) return history
  const entry: OutputHistoryEntry = {
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    ...(modelId ? { modelId } : {}),
    items,
  }
  return {
    ...history,
    [nodeId]: [entry, ...existing].slice(0, MAX_HISTORY_PER_NODE),
  }
}

const without = <T>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key))

const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

// A keyed surface can remount while its predecessor still owns admitted edits.
const closingSaves = new Set<{
  authority: PatchAuthority
  patchId: string
  done: Promise<string | undefined>
}>()

const SAVE_NOTICE =
  'Some canvas edits were not saved. The saved canvas is shown.'
// Keep only a bounded, in-memory notice keyed by account and canvas. Never retain
// a store, a rejected payload, or diagnostic text after the writes settle.
const closeNotices: Array<{ authority: PatchAuthority; patchId: string }> = []
function rememberCloseFailure(authority: PatchAuthority, patchId: string) {
  if (
    closeNotices.some(
      (notice) => notice.authority === authority && notice.patchId === patchId,
    )
  )
    return
  closeNotices.push({ authority, patchId })
  if (closeNotices.length > 32) closeNotices.shift()
}

/** Nodes whose computation can differ, including consumers of changed inputs. */
function affectedNodes(before: Patch, after: Patch): Set<string> {
  const affected = new Set<string>()
  if (before === after) return affected
  for (const edit of diffEdits(before, after)) {
    switch (edit.edit) {
      case 'set_param':
      case 'set_operator':
      case 'set_disabled':
      case 'remove_node':
        affected.add(edit.node_id)
        break
      case 'add_node':
        affected.add(edit.node.id)
        break
      case 'connect':
        affected.add(edit.wire.to.node)
        break
      case 'disconnect':
      case 'set_wire': {
        const wire = before.wires.find(({ id }) => id === edit.wire_id)
        if (wire) affected.add(wire.to.node)
        break
      }
      default:
        break
    }
  }
  const wires = [...before.wires, ...after.wires]
  for (const nodeId of affected) {
    for (const wire of wires)
      if (wire.from.node === nodeId) affected.add(wire.to.node)
  }
  return affected
}

/**
 * An edit makes a pending request out of date only while nobody has approved it.
 * Once a run started, it is paid for: its picture is collected whatever happened to
 * the block since, and shown as out of date.
 */
const outOfDateRequest = (pending: PendingProgramRun) =>
  pending.state === 'awaiting_approval' && !pending.runId

function optimisticView(base: PatchView, patch: Patch): PatchView {
  const status = { ...base.status }
  for (const nodeId of affectedNodes(base.patch, patch)) {
    const previous = status[nodeId]
    if (previous?.freshness === 'current')
      status[nodeId] = { ...previous, freshness: 'stale' }
  }
  return { ...base, patch, status }
}

/** Full item replacements may only overwrite the field the user actually saw. */
function itemsPreimage(before: Patch, edits: Array<PatchEdit>) {
  const owners = new Set<string>()
  for (const edit of edits)
    if (edit.edit === 'set_param' && edit.name === 'items')
      owners.add(edit.node_id)
  if (owners.size === 0) return undefined
  const project = (patch: Patch): Patch => ({
    id: patch.id,
    nodes: patch.nodes
      .filter(({ id }) => owners.has(id))
      .map(({ id, op, params }) => ({
        id,
        op,
        ...(params?.items === undefined
          ? {}
          : { params: { items: params.items } }),
      })),
    wires: [],
  })
  const expected = project(before)
  return (patch: Patch) => {
    if (diffEdits(expected, project(patch)).length > 0)
      throw new Error(
        'Items changed or the input was removed. Check the saved canvas before replacing them.',
      )
  }
}

function matchesOutput(status: NodeStatus, run: NodeRun | NodeStatus) {
  return (
    status.key === run.key &&
    JSON.stringify(status.outputs ?? {}) === JSON.stringify(run.outputs ?? {})
  )
}

function transientPollFailure(error: unknown): boolean {
  if (error instanceof TheoremTimeoutError) return true
  const cause =
    error instanceof TheoremError && error.statusCode === undefined
      ? error.cause
      : error
  return (
    (error instanceof TheoremError &&
      [408, 429, 502, 503, 504].includes(error.statusCode ?? 0)) ||
    (cause instanceof TypeError &&
      /failed to fetch|fetch failed|networkerror|load failed/i.test(
        cause.message,
      ))
  )
}

export function createPatchStore(options: PatchStoreOptions = {}): PatchStore {
  const send = options.send ?? sendPatch
  const pollMs = options.pollMs ?? 400
  const autoEvalPure = options.autoEvalPure === true
  let inflight = false
  let disposed = false
  let generation = 0
  let startTokens = 0
  const liveStarts = new Map<number, string>()
  let canvasTransport: OpenPatchTransport = (request) => send(request)
  let authority: PatchAuthority | undefined
  let saveError: string | undefined
  let saveFailures = 0
  let safeUndo: Array<Action> = []
  // Each history batch carries the opposite operation for its confirmed-state check.
  const historyBatches = new WeakMap<Array<PatchEdit>, Array<PatchEdit>>()
  const itemChecks = new WeakMap<Array<PatchEdit>, (patch: Patch) => void>()
  let catalogRequest = 0
  let openingConnection: ReturnType<typeof bindPatchTransport> | undefined
  const connect = (opened: number) =>
    options.send
      ? Promise.resolve({ send: options.send, authority: options.send })
      : bindPatchTransport(() => current(opened))
  const current = (opened: number) => !disposed && opened === generation
  const idleWaiters: Array<() => void> = []
  let runOrder = 0
  // Whose pending runs and pictures are written to local storage, once read back.
  let memoryOwner: RunMemoryOwner | undefined
  let remembering = false
  let stopWatchingOwner: (() => void) | undefined
  const adoptions = new Map<string, Promise<PatchView | undefined>>()
  // Blocks whose forced run failed while their picture was current: the failure is kept
  // for as long as the block stays as it was (its status key), then goes with the edit.
  const failedOnCurrent = new Map<string, string | undefined>()
  const runInputs = new Map<string, { view: PatchView; order: number }>()
  const latestSettlement = new Map<string, number>()
  const streamed = new Map<
    string,
    { runId: string; status: NodeStatus; prior?: NodeStatus }
  >()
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
      return optimisticView(confirmed, patch)
    }

    /** Keep run results the host's status does not contradict. */
    function adopt(view: PatchView, source: 'readback' | 'write') {
      const lastRun = { ...get().lastRun }
      const previous = get().view
      const affected = previous
        ? affectedNodes(previous.patch, view.patch)
        : new Set<string>()
      const pendingPrograms = { ...get().pendingPrograms }
      let pendingChanged = false
      for (const [nodeId, run] of Object.entries(lastRun)) {
        const status = view.status[nodeId]
        if (!status || affected.has(nodeId)) delete lastRun[nodeId]
        else if (
          produced(run.state) &&
          (status.freshness !== 'current' || !matchesOutput(status, run))
        )
          delete lastRun[nodeId]
        else if (
          !produced(run.state) &&
          status.freshness === 'current' &&
          !(
            failedOnCurrent.has(nodeId) &&
            failedOnCurrent.get(nodeId) === status.key
          )
        )
          delete lastRun[nodeId]
      }
      for (const nodeId of Object.keys(pendingPrograms)) {
        const status = view.status[nodeId]
        if (
          !status ||
          (affected.has(nodeId) && outOfDateRequest(pendingPrograms[nodeId]!))
        ) {
          delete pendingPrograms[nodeId]
          pendingChanged = true
        }
      }
      for (const [nodeId, result] of streamed) {
        const status = view.status[nodeId]
        if (
          source === 'write' &&
          status?.freshness === 'current' &&
          matchesOutput(status, result.status)
        )
          result.status = status
        else streamed.delete(nodeId)
      }
      set({
        confirmed: view,
        view: redraw(view, get().pending),
        lastRun,
        ...(pendingChanged ? { pendingPrograms } : {}),
      })
    }

    function wakeIdle() {
      if (inflight || get().pending.length > 0) return
      for (const resolve of idleWaiters.splice(0)) resolve()
    }

    function recheckUndoAfterFailure(view: PatchView) {
      // A later queued edit may have changed a field an earlier undo would restore.
      let patch = view.patch
      try {
        for (const action of [...safeUndo].reverse()) {
          const before = applyEdits(patch, action.backward)
          const replayed = applyEdits(before, action.forward)
          if (diffEdits(patch, replayed).length > 0)
            throw new Error('History diverged')
          patch = before
        }
      } catch {
        safeUndo = []
        set({ undoStack: [] })
      }
    }

    async function pump(): Promise<void> {
      if (inflight) return
      const { pending, patchId, confirmed } = get()
      const edits = pending[0]
      if (!edits || !patchId || !confirmed) return wakeIdle()
      const canDrain = () => get().patchId === patchId
      inflight = true
      const opposite = historyBatches.get(edits)
      const checkItems = itemChecks.get(edits)
      try {
        checkItems?.(confirmed.patch)
        if (opposite) {
          const changed = applyEdits(confirmed.patch, edits)
          if (
            diffEdits(confirmed.patch, applyEdits(changed, opposite)).length > 0
          )
            throw new Error(
              'The canvas changed. This history step was not applied.',
            )
        }
        let answer = await canvasTransport(
          {
            action: 'edit',
            patch_id: patchId,
            edits,
            base_revision: confirmed.revision,
          },
          canDrain,
        )
        if (
          answer.result === 'refused' &&
          answer.code === REFUSAL.staleRevision
        ) {
          // Refresh on a competing head. Only ordinary edits can be rebased.
          const fresh = answerOf(
            await canvasTransport(
              { action: 'get', patch_id: patchId },
              canDrain,
            ),
            'patch',
          )
          safeUndo = []
          // A queued history step was computed from this optimistic chain.
          // Do not save its stale head after dropping the requested history step.
          const queued = get().pending
          const remaining = queued.filter(
            (batch) => batch === edits || !historyBatches.has(batch),
          )
          set({ pending: remaining, undoStack: [], redoStack: [] })
          adopt(fresh.view, 'readback')
          if (opposite)
            throw new Error(
              'The canvas changed. This history step was not applied.',
            )
          if (remaining.length !== queued.length)
            throw new Error(
              'The canvas changed. The edit was not saved and its history step was not applied.',
            )
          checkItems?.(fresh.view.patch)
          answer = await canvasTransport(
            {
              action: 'edit',
              patch_id: patchId,
              edits,
              base_revision: fresh.view.revision,
            },
            canDrain,
          )
        }
        const view = answerOf(answer, 'patch').view
        const priorPatch = confirmed.patch
        set({ pending: get().pending.slice(1) })
        adopt(view, 'write')
        if (saveError) recheckUndoAfterFailure(view)
        if (autoEvalPure && get().pending.length === 0) {
          const changed = affectedNodes(priorPatch, view.patch)
          for (const nodeId of changed) {
            const node = view.patch.nodes.find((n) => n.id === nodeId)
            const spec = node ? get().specFor(node.op) : undefined
            if (
              !node ||
              node.disabled ||
              !spec ||
              spec.effect !== 'pure' ||
              spec.hints?.runnable === false ||
              spec.inputs.length === 0
            )
              continue
            const status = view.status[nodeId]
            if (status?.freshness === 'current') continue
            // Only auto-evaluate pure blocks when no paid upstream is required to run.
            const hasPaidUpstream = view.patch.wires.some((wire) => {
              if (wire.to.node !== nodeId) return false
              const up = view.patch.nodes.find((n) => n.id === wire.from.node)
              const upSpec = up ? get().specFor(up.op) : undefined
              return (
                upSpec !== undefined &&
                upSpec.effect !== 'pure' &&
                view.status[up!.id]?.freshness !== 'current'
              )
            })
            if (!hasPaidUpstream) void get().run(nodeId, 'none')
          }
        }
      } catch (error) {
        // Remaining history steps were computed from the optimistic history chain.
        const rest = get()
          .pending.slice(1)
          .filter((batch) => !historyBatches.has(batch))
        const base = get().confirmed
        saveFailures += 1
        saveError =
          error instanceof PatchRefused && error.code === REFUSAL.invalidEdit
            ? 'That change could not be made. The canvas was refreshed.'
            : describe(error)
        set({
          pending: rest,
          error: saveError,
          undoStack: safeUndo,
          redoStack: [],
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
      runInputs.delete(runId)
    }

    /** Fold a run's new events into node status, as they arrive. */
    function merge(run: RunView) {
      const state = get()
      const track = state.runs[run.run_id]
      const input = runInputs.get(run.run_id)
      if (!track || track.done || !input) return
      const affected = state.view
        ? affectedNodes(input.view.patch, state.view.patch)
        : new Set<string>()
      const revisionMatches = state.confirmed?.revision === input.view.revision
      const running = { ...state.running }
      const lastRun = { ...state.lastRun }
      const pendingPrograms = { ...state.pendingPrograms }
      let outputHistory = state.outputHistory
      let pendingChanged = false
      let view = state.view
      let confirmed = state.confirmed
      for (const event of run.events) {
        if (event.seq <= track.lastSeq) continue
        if (event.phase === 'started' || event.phase === 'progress') {
          const owner = running[event.node_id]
          if (
            state.view?.patch.nodes.some(({ id }) => id === event.node_id) &&
            (!owner || (runInputs.get(owner)?.order ?? 0) <= input.order) &&
            (latestSettlement.get(event.node_id) ?? 0) <= input.order
          )
            running[event.node_id] = run.run_id
        }
        const settled = event.settled
        if (!settled) continue
        if (running[settled.node_id] === run.run_id)
          delete running[settled.node_id]
        if (
          !revisionMatches ||
          affected.has(settled.node_id) ||
          (latestSettlement.get(settled.node_id) ?? 0) > input.order ||
          !state.view?.patch.nodes.some(({ id }) => id === settled.node_id)
        )
          continue
        latestSettlement.set(settled.node_id, input.order)
        lastRun[settled.node_id] = settled
        const held = confirmed?.status[settled.node_id]
        if (!produced(settled.state) && held?.freshness === 'current')
          failedOnCurrent.set(settled.node_id, held.key)
        const pendingProgram = readPendingProgramRun(settled.detail)
        if (pendingProgram) {
          // A started run is not replaced by a new request: it is still paid for.
          // Nor one that is being started: the answer of a Run pressed before the press of Approve
          // may come back granted, and would start a second, different, paid run.
          if (
            (isLiveProgramRun(pendingPrograms[settled.node_id]) ||
              get().starting[settled.node_id]) &&
            pendingProgram.state === 'awaiting_approval'
          )
            continue
          pendingPrograms[settled.node_id] = {
            ...pendingProgram,
            ...(track.nodeId !== settled.node_id
              ? { continuationTargetId: track.nodeId }
              : {}),
          }
          pendingChanged = true
        } else if (
          produced(settled.state) &&
          pendingPrograms[settled.node_id]
        ) {
          delete pendingPrograms[settled.node_id]
          pendingChanged = true
        }
        if (produced(settled.state)) {
          const status = {
            freshness: 'current' as const,
            outputs: settled.outputs ?? {},
            ...(settled.key ? { key: settled.key } : {}),
          }
          const earlier = streamed.get(settled.node_id)
          const previous = confirmed?.status[settled.node_id]
          streamed.set(settled.node_id, {
            runId: run.run_id,
            status,
            prior:
              earlier && earlier.status === previous ? earlier.prior : previous,
          })
          const items = outputItemsFrom(settled.outputs)
          if (items.length > 0 && settled.state === 'done') {
            const node = view?.patch.nodes.find((n) => n.id === settled.node_id)
            const modelId =
              typeof node?.params?.model === 'string'
                ? node.params.model
                : undefined
            outputHistory = appendHistory(
              outputHistory,
              settled.node_id,
              items,
              modelId,
            )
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
        outputHistory,
        ...(pendingChanged ? { pendingPrograms } : {}),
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

    async function refresh(opened: number, preserveError = false) {
      const { patchId } = get()
      if (!current(opened) || !patchId || inflight || get().pending.length > 0)
        return
      const confirmed = get().confirmed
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
          get().confirmed !== confirmed ||
          fresh.view.revision < (confirmed?.revision ?? 0)
        )
          return
        adopt(fresh.view, 'readback')
      } catch (error) {
        if (current(opened) && !preserveError) set({ error: describe(error) })
      }
    }

    async function loseRun(runId: string, opened: number, error: PatchRefused) {
      const state = get()
      const track = state.runs[runId]
      if (!current(opened) || !track || track.done) return
      const runs = { ...state.runs }
      delete runs[runId]
      const running = Object.fromEntries(
        Object.entries(state.running).filter(([, owner]) => owner !== runId),
      )
      const lastRun = { ...state.lastRun }
      let confirmed = state.confirmed
      const input = runInputs.get(runId)
      if (confirmed) {
        const status = { ...confirmed.status }
        for (const [nodeId, result] of streamed) {
          if (result.runId !== runId) continue
          streamed.delete(nodeId)
          if (status[nodeId] !== result.status) continue
          const prior = result.prior
          status[nodeId] = prior
            ? {
                ...prior,
                freshness:
                  prior.freshness === 'current' ? 'stale' : prior.freshness,
              }
            : { freshness: 'empty' }
          if (latestSettlement.get(nodeId) === input?.order)
            delete lastRun[nodeId]
        }
        confirmed = { ...confirmed, status }
      }
      const isOperationNotRunning = error.code === REFUSAL.operationNotRunning
      set({
        runs,
        running,
        lastRun,
        confirmed,
        ...(confirmed ? { view: redraw(confirmed, state.pending) } : {}),
        ...(isOperationNotRunning ? {} : { error: error.message }),
      })
      await refresh(opened, true)
      if (!current(opened)) return
      const after = get()
      const reconciledCurrent =
        after.view?.status[track.nodeId]?.freshness === 'current' ||
        Boolean(after.pendingPrograms[track.nodeId])
      if (isOperationNotRunning && !reconciledCurrent) {
        set({
          error:
            'The canvas run stopped before reporting back. Run the block again to refresh.',
        })
      }
      settleRun(runId)
    }

    async function poll(runId: string, opened: number, retriedCursor?: number) {
      if (!current(opened)) return
      const track = get().runs[runId]
      if (!track || track.done) return settleRun(runId)
      const schedule = (cursor?: number) => {
        const timer = setTimeout(() => {
          timers.delete(timer)
          void poll(runId, opened, cursor)
        }, pollMs)
        timers.add(timer)
      }
      try {
        const run = answerOf(
          await canvasTransport({
            action: 'run_status',
            run_id: runId,
            after_seq: track.lastSeq,
          }),
          'run',
        ).run
        if (!current(opened) || get().runs[runId]?.done !== false) return
        merge(run)
        if (run.done) {
          await refresh(opened)
          return settleRun(runId)
        }
      } catch (error) {
        if (!current(opened) || get().runs[runId]?.done !== false) return
        if (
          error instanceof PatchRefused &&
          (error.code === REFUSAL.unknownRun ||
            error.code === REFUSAL.operationNotRunning)
        )
          return loseRun(runId, opened, error)
        if (transientPollFailure(error) && retriedCursor !== track.lastSeq)
          return schedule(track.lastSeq)
        const runs = { ...get().runs }
        delete runs[runId]
        const running = Object.fromEntries(
          Object.entries(get().running).filter(([, owner]) => owner !== runId),
        )
        set({ runs, running })
        await refresh(opened, true)
        if (!current(opened)) return
        const settled =
          get().view?.status[track.nodeId]?.freshness === 'current' ||
          Boolean(get().pendingPrograms[track.nodeId])
        if (!settled) set({ error: describe(error) })
        return settleRun(runId)
      }
      schedule(retriedCursor)
    }

    function enqueue(
      edits: Array<PatchEdit>,
      record: boolean,
      opposite?: Array<PatchEdit>,
    ) {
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
      if (get().pending.length === 0) {
        saveError = undefined
        safeUndo = record ? get().undoStack : []
      } else if (!record) {
        safeUndo = []
      }
      // Use a distinct queue entry even when an action reuses its edit array.
      const batch = [...edits]
      if (opposite) historyBatches.set(batch, opposite)
      const checkItems = itemsPreimage(view.patch, batch)
      if (checkItems) itemChecks.set(batch, checkItems)
      const affected = affectedNodes(view.patch, next)
      const nextPendingPrograms = Object.fromEntries(
        Object.entries(get().pendingPrograms).filter(
          ([id, entry]) =>
            !affected.has(id) ||
            (!outOfDateRequest(entry) &&
              next.nodes.some((node) => node.id === id)),
        ),
      )
      set((state) => ({
        view: optimisticView(view, next),
        lastRun: Object.fromEntries(
          Object.entries(state.lastRun).filter(([id]) => !affected.has(id)),
        ),
        pendingPrograms: nextPendingPrograms,
        pending: [...state.pending, batch],
        ...(record && !saveError
          ? {
              undoStack: [...state.undoStack, { forward: edits, backward }],
              redoStack: [],
            }
          : {}),
      }))
      void pump()
    }

    /**
     * Read back what this owner's canvas remembers (pending runs, picture history) and start
     * writing it. The owner may only be known after the canvas opened, so wait for it; what
     * this session already holds wins over what was remembered.
     */
    function hydrateRunMemory(opened: number, patchId: string): boolean {
      const owner = useScopedCanvasViews.getState().owner ?? undefined
      const view = get().view
      if (!owner || !view || !current(opened) || get().patchId !== patchId)
        return false
      memoryOwner = owner
      const remembered = readRunMemory(
        owner,
        patchId,
        new Set(view.patch.nodes.map((node) => node.id)),
      )
      const held = get()
      const history = { ...remembered.history }
      for (const [nodeId, entries] of Object.entries(held.outputHistory)) {
        const known = new Set(entries.map((entry) => entry.id))
        history[nodeId] = [
          ...entries,
          ...(history[nodeId] ?? []).filter((entry) => !known.has(entry.id)),
        ].slice(0, MAX_HISTORY_PER_NODE)
      }
      remembering = true
      set({
        pendingPrograms: { ...remembered.pending, ...held.pendingPrograms },
        outputHistory: history,
      })
      return true
    }

    function watchOwnerForMemory(opened: number, patchId: string) {
      stopWatchingOwner?.()
      stopWatchingOwner = undefined
      if (hydrateRunMemory(opened, patchId)) return
      const stop = useScopedCanvasViews.subscribe((state) => {
        if (!state.owner) return
        if (hydrateRunMemory(opened, patchId)) {
          stop()
          stopWatchingOwner = undefined
        }
      })
      stopWatchingOwner = stop
    }

    async function adoptRun(
      nodeId: string,
      programRunId: string,
      programNodeId: string | undefined,
    ): Promise<PatchView | undefined> {
      const opened = generation
      const { patchId } = get()
      if (!patchId || disposed || get().loading) return undefined
      const continuationTargetId =
        get().pendingPrograms[nodeId]?.continuationTargetId
      try {
        await get().waitForSave()
        if (!current(opened)) return undefined
        const answer = answerOf(
          await canvasTransport({
            action: 'adopt_program_run',
            patch_id: patchId,
            node_id: nodeId,
            program_run_id: programRunId,
            ...(programNodeId ? { program_node_id: programNodeId } : {}),
          }),
          'patch',
        )
        const view = answer.view
        // A newer run's picture is on the block already (another tab): this one is done, it
        // changes nothing, and the chain it was part of is not carried on from it.
        const superseded = answer.adoption?.outcome === 'superseded'
        if (!current(opened)) return undefined
        const nextPending = { ...get().pendingPrograms }
        delete nextPending[nodeId]
        const nextLastRun = { ...get().lastRun }
        delete nextLastRun[nodeId]
        const adoptedItems = outputItemsFrom(view.status[nodeId]?.outputs)
        const node = view.patch.nodes.find((n) => n.id === nodeId)
        const modelId =
          typeof node?.params?.model === 'string'
            ? node.params.model
            : undefined
        const outputHistory = superseded
          ? get().outputHistory
          : appendHistory(get().outputHistory, nodeId, adoptedItems, modelId)
        set({
          pendingPrograms: nextPending,
          lastRun: nextLastRun,
          outputHistory,
          adoptErrors: without(get().adoptErrors, nodeId),
          adoptRetryable: without(get().adoptRetryable, nodeId),
          error: undefined,
        })
        adopt(view, 'write')
        if (
          !superseded &&
          // Only a picture that matches the block as it is now moves the chain on.
          view.status[nodeId]?.freshness === 'current' &&
          continuationTargetId &&
          continuationTargetId !== nodeId &&
          view.patch.nodes.some(
            (candidate) => candidate.id === continuationTargetId,
          )
        ) {
          void get().run(continuationTargetId, 'none')
        }
        return view
      } catch (error) {
        if (current(opened))
          set({
            error: describe(error),
            adoptErrors: { ...get().adoptErrors, [nodeId]: describe(error) },
            adoptRetryable: {
              ...get().adoptRetryable,
              [nodeId]: !(error instanceof PatchRefused),
            },
          })
        return undefined
      }
    }

    return {
      pending: [],
      catalog: [],
      runs: {},
      running: {},
      lastRun: {},
      pendingPrograms: {},
      adoptErrors: {},
      adoptRetryable: {},
      startErrors: {},
      keptRuns: {},
      starting: {},
      epoch: 0,
      outputHistory: {},
      undoStack: [],
      redoStack: [],
      loading: false,

      async load(patchId) {
        get().dispose()
        const previous = { patchId: get().patchId, authority }
        const pendingSaves = [...closingSaves].filter(
          (save) => save.patchId === patchId,
        )
        disposed = false
        const opened = generation
        openingConnection = get()
          .settled()
          .then(() => {
            if (!current(opened))
              throw new Error('The canvas opening was replaced.')
            authority = undefined
            liveStarts.clear()
            remembering = false
            stopWatchingOwner?.()
            stopWatchingOwner = undefined
            canvasTransport = (request) => send(request)
            set({
              patchId,
              view: undefined,
              confirmed: undefined,
              undoStack: [],
              redoStack: [],
              lastRun: {},
              pendingPrograms: {},
              adoptErrors: {},
              adoptRetryable: {},
              startErrors: {},
              keptRuns: {},
              starting: {},
              epoch: generation,
              outputHistory: {},
            })
            return connect(opened)
          })
        set({ loading: true, error: undefined, catalog: [] })
        try {
          const connection = await openingConnection
          if (!current(opened)) return
          const saves = pendingSaves.filter(
            (save) => save.authority === connection.authority,
          )
          const failures = await Promise.all(saves.map((save) => save.done))
          if (!current(opened)) return
          if (
            previous.patchId === patchId &&
            previous.authority === connection.authority
          )
            failures.push(saveError)
          const view = answerOf(
            await connection.send({ action: 'get', patch_id: patchId }),
            'patch',
          ).view
          if (!current(opened)) return
          canvasTransport = connection.send
          authority = connection.authority
          saveError = undefined
          adopt(view, 'readback')
          watchOwnerForMemory(opened, patchId)
          const notice = closeNotices.findIndex(
            (item) =>
              item.authority === connection.authority &&
              item.patchId === patchId,
          )
          if (notice >= 0) closeNotices.splice(notice, 1)
          set({
            loading: false,
            error:
              failures.find((failure) => failure !== undefined) ??
              (notice >= 0 ? SAVE_NOTICE : undefined),
          })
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
          await get().waitForSave()
          if (!current(opened)) return
          const view = answerOf(
            await canvasTransport({
              action: on ? 'publish' : 'unpublish',
              patch_id: patchId,
            }),
            'patch',
          ).view
          if (!current(opened)) return
          if (view.revision >= (get().confirmed?.revision ?? 0))
            adopt(view, 'write')
          await get().loadCatalog()
        } catch (error) {
          if (current(opened)) set({ error: describe(error) })
        }
      },

      async loadCatalog() {
        if (disposed) return
        const opened = generation
        const request = ++catalogRequest
        const isLatest = () => current(opened) && request === catalogRequest
        try {
          openingConnection ??= connect(opened)
          const connection = await openingConnection
          if (!isLatest()) return
          const catalog = answerOf(
            await connection.send({ action: 'catalog' }, isLatest),
            'catalog',
          ).operators
          if (isLatest()) set({ catalog })
        } catch (error) {
          if (isLatest()) set({ error: describe(error) })
        }
      },

      edit(edits, { record = true } = {}) {
        enqueue(edits, record)
      },

      undo() {
        if (disposed || get().loading) return
        const action = get().undoStack.at(-1)
        if (!action) return
        set((state) => ({
          undoStack: state.undoStack.slice(0, -1),
          redoStack: [...state.redoStack, action],
        }))
        enqueue(action.backward, false, action.forward)
      },

      redo() {
        if (disposed || get().loading) return
        const action = get().redoStack.at(-1)
        if (!action) return
        set((state) => ({
          redoStack: state.redoStack.slice(0, -1),
          undoStack: [...state.undoStack, action],
        }))
        enqueue(action.forward, false, action.backward)
      },

      async run(nodeId, force = 'none') {
        const opened = generation
        const { patchId } = get()
        if (!patchId || disposed || get().loading || !get().confirmed)
          return undefined
        // A block with a started run is waiting on it: running again would pay twice.
        if (isLiveProgramRun(get().pendingPrograms[nodeId])) return undefined
        // Nor while an approval, a grant or an auto-start is under way: its run does not exist yet.
        if (get().starting[nodeId]) return undefined
        // A run computes what the host holds, so it waits for edits to land first.
        try {
          await get().waitForSave()
          const input = get().confirmed
          if (!current(opened) || !input) return undefined
          const order = ++runOrder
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
          runInputs.set(run.run_id, { view: input, order })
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
            running:
              (runInputs.get(state.running[nodeId] ?? '')?.order ?? 0) <=
                order && (latestSettlement.get(nodeId) ?? 0) <= order
                ? { ...state.running, [nodeId]: run.run_id }
                : state.running,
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
          if (!current(opened)) return undefined
          // A run the host refuses (too many pictures for the model, say) says why on
          // the block it was asked for, not only in the notice at the foot of the canvas.
          if (error instanceof PatchRefused) {
            const held = get().confirmed?.status[nodeId]
            if (held?.freshness === 'current')
              failedOnCurrent.set(nodeId, held.key)
            set((state) => ({
              lastRun: {
                ...state.lastRun,
                [nodeId]: {
                  node_id: nodeId,
                  state: 'failed',
                  message: error.message,
                  elapsed_ms: 0,
                },
              },
            }))
          }
          set({ error: describe(error) })
          return undefined
        }
      },

      setPendingProgram(nodeId, pending) {
        const next = { ...get().pendingPrograms }
        if (pending) next[nodeId] = pending
        else delete next[nodeId]
        const stale = get().lastRun[nodeId]
        set({
          pendingPrograms: next,
          ...(pending
            ? // A start that worked is on the block: the reason an earlier one failed goes.
              pending.runId
              ? { startErrors: without(get().startErrors, nodeId) }
              : {}
            : {
                adoptErrors: without(get().adoptErrors, nodeId),
                adoptRetryable: without(get().adoptRetryable, nodeId),
                startErrors: without(get().startErrors, nodeId),
                // What it said ("Approve this image run") goes with the request.
                ...(stale && readPendingProgramRun(stale.detail)
                  ? { lastRun: without(get().lastRun, nodeId) }
                  : {}),
              }),
        })
      },

      setStartError(nodeId, message) {
        set({
          startErrors: message
            ? { ...get().startErrors, [nodeId]: message }
            : without(get().startErrors, nodeId),
        })
      },

      beginStart(nodeId) {
        const token = ++startTokens
        liveStarts.set(token, nodeId)
        set({
          starting: {
            ...get().starting,
            [nodeId]: (get().starting[nodeId] ?? 0) + 1,
          },
        })
        return token
      },

      endStart(token) {
        const nodeId = liveStarts.get(token)
        // Already ended, or begun on a canvas that has been left since: not this canvas's start.
        if (nodeId === undefined) return
        liveStarts.delete(token)
        const left = (get().starting[nodeId] ?? 0) - 1
        set({
          starting:
            left > 0
              ? { ...get().starting, [nodeId]: left }
              : without(get().starting, nodeId),
        })
      },

      isStarting: (nodeId) => (get().starting[nodeId] ?? 0) > 0,

      claimKept(nodeId, runId) {
        const key = `${nodeId}:${runId}`
        const pending = get().pendingPrograms[nodeId]
        // What was kept is written on the entry, so it holds after the tab is closed too.
        if (get().keptRuns[key] || (pending?.runId === runId && pending.kept))
          return false
        set({ keptRuns: { ...get().keptRuns, [key]: true } })
        if (pending?.runId === runId)
          get().setPendingProgram(nodeId, { ...pending, kept: true })
        return true
      },

      abandonProgramRun(nodeId, message) {
        get().setPendingProgram(nodeId, undefined)
        set({ error: message })
      },

      adoptProgramRun(nodeId, programRunId, programNodeId) {
        const key = JSON.stringify([nodeId, programRunId, programNodeId ?? ''])
        const held = adoptions.get(key)
        if (held) return held
        const adoption = adoptRun(nodeId, programRunId, programNodeId).finally(
          () => adoptions.delete(key),
        )
        adoptions.set(key, adoption)
        return adoption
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
          if (!current(opened)) return
          merge(run)
          if (run.done) {
            await refresh(opened)
            settleRun(runId)
          }
        } catch (error) {
          if (!current(opened) || get().runs[runId]?.done !== false) return
          if (
            error instanceof PatchRefused &&
            error.code === REFUSAL.unknownRun
          )
            await loseRun(runId, opened, error)
          else set({ error: describe(error) })
        }
      },

      settled() {
        if (!inflight && get().pending.length === 0) return Promise.resolve()
        return new Promise<void>((resolve) => idleWaiters.push(resolve))
      },

      async waitForSave() {
        const failures = saveFailures
        const priorError = saveError
        await get().settled()
        const error = priorError ?? saveError
        if (error || failures !== saveFailures)
          throw new Error(error ?? SAVE_NOTICE)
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
          adopt(fresh, 'readback')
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
        saveError = undefined
        set({ error: undefined })
      },

      dispose() {
        const { patchId, pending } = get()
        if (!disposed && authority && patchId && saveError)
          rememberCloseFailure(authority, patchId)
        if (!disposed && authority && patchId && pending.length > 0) {
          const failures = saveFailures
          const save = {
            authority,
            patchId,
            done: get()
              .settled()
              .then(() => saveError),
          }
          closingSaves.add(save)
          void save.done.then(() => {
            closingSaves.delete(save)
            if (saveFailures !== failures || saveError)
              rememberCloseFailure(save.authority, save.patchId)
          })
        }
        openingConnection = undefined
        remembering = false
        stopWatchingOwner?.()
        stopWatchingOwner = undefined
        disposed = true
        generation += 1
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
        for (const runId of runWaiters.keys()) settleRun(runId)
        runInputs.clear()
        latestSettlement.clear()
        failedOnCurrent.clear()
        streamed.clear()
        set({ runs: {}, running: {} })
      },
    }
  })
  store.subscribe((state, before) => {
    if (
      !remembering ||
      !memoryOwner ||
      !state.patchId ||
      !state.view ||
      (state.pendingPrograms === before.pendingPrograms &&
        state.outputHistory === before.outputHistory &&
        state.view.patch.nodes === before.view?.patch.nodes)
    )
      return
    writeRunMemory(
      memoryOwner,
      state.patchId,
      { pending: state.pendingPrograms, history: state.outputHistory },
      new Set(state.view.patch.nodes.map((node) => node.id)),
    )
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
