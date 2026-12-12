// SOURCING: React state, a module Web Worker (part.worker.ts), and lib/patch/part-compute.
// Runs parts for the page: one worker for all of them, the newest request for a part
// replacing one that has not started, a run that takes too long stopped with its
// worker, and the solids of recent parts kept so going back to one is immediate. Where
// there is no worker (tests), parts run in-process on the same kernel.
import { useEffect, useState } from 'react'
import { holdPartMesh } from './models'
import { partKey } from './part'
import type { Part } from './part'
import { solidWith } from './part-compute'
import type { PartSolid } from './part-compute'

/** A script that runs longer than this is stopped. */
const LONGEST_RUN_MS = 15_000
/**
 * A part opened in CADrs may load the app's document code first and rebuild its document
 * after the script (part-cadrs).
 */
const LONGEST_CADRS_RUN_MS = 60_000
const KEPT = 48

/** A solid, with the key of the part that made it. */
export type KeptSolid = PartSolid & { key: string }

const kept = new Map<string, KeptSolid>()
/** Kept, with its mesh where the model layer reads it before anything shows the key. */
function keep(key: string, solid: PartSolid): KeptSolid {
  const tagged = { ...solid, key }
  holdPartMesh(key, solid.bodies)
  kept.delete(key)
  kept.set(key, tagged)
  while (kept.size > KEPT) kept.delete(kept.keys().next().value as string)
  return tagged
}

type Waiting = {
  key: string
  part: Part
  settle: Array<{ resolve: (solid: KeptSolid) => void; reject: (error: Error) => void }>
}

let worker: Worker | undefined
let nextId = 1
let running: (Waiting & { id: number; timer: ReturnType<typeof setTimeout> }) | undefined
/** Waiting requests by lane: a newer request in a lane replaces one not yet started. */
const queue = new Map<string, Waiting>()

function stopWorker() {
  worker?.terminate()
  worker = undefined
}

function startWorker(): Worker {
  const made = new Worker(new URL('./part.worker.ts', import.meta.url), {
    type: 'module',
  })
  made.onmessage = (
    event: MessageEvent<{ id: number; solid?: PartSolid; error?: string }>,
  ) => {
    const done = running
    if (!done || done.id !== event.data.id) return
    clearTimeout(done.timer)
    running = undefined
    if (event.data.solid) {
      const solid = keep(done.key, event.data.solid)
      for (const { resolve } of done.settle) resolve(solid)
    } else {
      const error = new Error(event.data.error ?? 'The kernel stopped')
      for (const { reject } of done.settle) reject(error)
    }
    pump()
  }
  made.onerror = (event) => {
    event.preventDefault()
    const done = running
    running = undefined
    stopWorker()
    if (done) {
      clearTimeout(done.timer)
      const error = new Error(event.message || 'The kernel stopped')
      for (const { reject } of done.settle) reject(error)
    }
    pump()
  }
  return made
}

function pump() {
  if (running) return
  const lane = queue.keys().next().value as string | undefined
  if (lane === undefined) return
  const waiting = queue.get(lane)!
  queue.delete(lane)
  const ready = kept.get(waiting.key)
  if (ready) {
    for (const { resolve } of waiting.settle) resolve(ready)
    return pump()
  }
  worker ??= startWorker()
  const id = nextId++
  const longest = waiting.part.cadrs ? LONGEST_CADRS_RUN_MS : LONGEST_RUN_MS
  const timer = setTimeout(() => {
    if (running?.id !== id) return
    const done = running
    running = undefined
    stopWorker()
    const error = new Error(
      `The script ran for more than ${longest / 1000} seconds and was stopped`,
    )
    for (const { reject } of done.settle) reject(error)
    pump()
  }, longest)
  running = { ...waiting, id, timer }
  worker.postMessage({ id, part: waiting.part })
}

async function runInProcess(part: Part): Promise<PartSolid> {
  const { ensureCadrsWasm } = await import('@/lib/spatial-xanadu/cadrs-wasm')
  if (!(await ensureCadrsWasm())) throw new Error('The CAD kernel did not load')
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  if (part.cadrs) {
    const { cadrsSolidWith } = await import('./part-cadrs')
    return cadrsSolidWith(
      { step: wasm.cadrs_featurescript_step, read: wasm.cadrs_read_step_json },
      { ...part, cadrs: part.cadrs },
      wasm.cadrs_read_features_json,
    )
  }
  return solidWith(wasm.cadrs_run_featurescript_json, part, wasm.cadrs_read_features_json)
}

/**
 * The solid a part makes. `lane` names who is asking (a node): a newer request in the
 * same lane replaces one that has not started, so a drag runs only what it still needs.
 */
export function solvePart(part: Part, lane = partKey(part)): Promise<KeptSolid> {
  const key = partKey(part)
  const ready = kept.get(key)
  if (ready) return Promise.resolve(keep(key, ready))
  if (typeof Worker === 'undefined') {
    return runInProcess(part).then((solid) => keep(key, solid))
  }
  return new Promise((resolve, reject) => {
    const waiting = queue.get(lane)
    if (waiting && waiting.key === key) waiting.settle.push({ resolve, reject })
    else {
      // What the replaced request's callers wait for is this newer part.
      const settle = [...(waiting?.settle ?? []), { resolve, reject }]
      queue.set(lane, { key, part, settle })
    }
    pump()
  })
}

export type PartState =
  | { state: 'running'; solid?: KeptSolid }
  | { state: 'ready'; solid: KeptSolid }
  | { state: 'failed'; message: string; solid?: KeptSolid }

/** A part's solid for a component: the last one shown stays while the next runs. */
export function usePartSolid(part: Part | undefined, lane: string): PartState {
  const key = part ? partKey(part) : ''
  const [state, setState] = useState<PartState>(() => {
    const ready = key ? kept.get(key) : undefined
    return ready ? { state: 'ready', solid: ready } : { state: 'running' }
  })
  useEffect(() => {
    if (!part) return
    let current = true
    const ready = kept.get(key)
    if (ready) {
      setState({ state: 'ready', solid: ready })
      return
    }
    setState((before) => ({ state: 'running', solid: before.solid }))
    solvePart(part, lane).then(
      (solid) => {
        if (current && partKey(part) === key) setState({ state: 'ready', solid })
      },
      (error: Error) => {
        if (current)
          setState((before) => ({
            state: 'failed',
            message: error.message,
            solid: before.solid,
          }))
      },
    )
    return () => {
      current = false
    }
    // `key` stands for the part.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lane])
  return state
}
