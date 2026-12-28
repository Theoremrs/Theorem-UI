// SOURCING: React state, a module Web Worker (part.worker.ts), and lib/patch/part-compute.
// Runs parts for the page: one worker for all of them, the newest request for a part
// replacing one that has not started, a run that takes too long stopped with its
// worker, and the solids of recent parts kept so going back to one is immediate. Where
// there is no worker (tests), parts run in-process on the same kernel. The same worker
// edits parts' CADrs documents and makes parts from CAD files (lib/patch/studio).
import { useEffect, useState } from 'react'
import { holdPartMesh } from './models'
import { partKey } from './part'
import type { Part } from './part'
import { solidWith } from './part-compute'
import type { PartSolid } from './part-compute'
import type { PartCadrs } from './part'
import type { StudioAddable, StudioEdit } from './studio'

/** A script that runs longer than this is stopped. */
const LONGEST_RUN_MS = 15_000
/**
 * A part with a CADrs document may load CADrs's Part Studio first and rebuild its document
 * after the script (lib/patch/studio).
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

/**
 * One run of a part's script on the kernel: a solid found already made is not a run.
 * `lane` names who asked for it (a node).
 */
export type PartRunRecord = {
  runId: string
  lane: string
  key: string
  startedAt: number
  settledAt?: number
  outcome?: 'made' | 'failed' | 'stopped'
}

const LOGGED = 512
const runLog: Array<PartRunRecord> = []
let logged = 0

function logRun(lane: string, key: string): PartRunRecord {
  const record: PartRunRecord = {
    runId: `kernel-run:${(++logged).toString(36)}:${key}`,
    lane,
    key,
    startedAt: Date.now(),
  }
  runLog.push(record)
  if (runLog.length > LOGGED) runLog.shift()
  return record
}

function settleRun(record: PartRunRecord, outcome: PartRunRecord['outcome']) {
  record.settledAt = Date.now()
  record.outcome = outcome
}

/** The solid kept for a part's key, if it has been made on this page. */
export const keptSolid = (key: string): KeptSolid | undefined => kept.get(key)

/** The kernel runs of this page, oldest first; `lane` keeps one asker's. */
export function partRuns(lane?: string): Array<PartRunRecord> {
  return runLog
    .filter((record) => lane === undefined || record.lane === lane)
    .map((record) => ({ ...record }))
}

/** Runs asked for and not yet settled: the one running, then the ones waiting. */
export function unsettledPartRuns(): Array<string> {
  return [
    ...(running ? [running.record.runId] : []),
    ...[...queue.entries()].map(([lane, waiting]) => `waiting:${lane}:${waiting.key}`),
  ]
}

type Waiting = {
  key: string
  lane: string
  part: Part
  settle: Array<{ resolve: (solid: KeptSolid) => void; reject: (error: Error) => void }>
}

let worker: Worker | undefined
let nextId = 1
let running:
  | (Waiting & {
      id: number
      timer: ReturnType<typeof setTimeout>
      record: PartRunRecord
    })
  | undefined
/** Waiting requests by lane: a newer request in a lane replaces one not yet started. */
const queue = new Map<string, Waiting>()

/** Edits and imports asked of the worker, by id: they wait for no lane. */
const calls = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

function stopWorker() {
  worker?.terminate()
  worker = undefined
  const error = new Error('The kernel stopped')
  for (const { reject } of calls.values()) reject(error)
  calls.clear()
}

function startWorker(): Worker {
  const made = new Worker(new URL('./part.worker.ts', import.meta.url), {
    type: 'module',
  })
  made.onmessage = (
    event: MessageEvent<{
      id: number
      solid?: PartSolid
      edited?: StudioEdited
      imported?: Part
      addable?: Array<StudioAddable>
      error?: string
    }>,
  ) => {
    const asked = calls.get(event.data.id)
    if (asked) {
      calls.delete(event.data.id)
      if (event.data.error !== undefined) asked.reject(new Error(event.data.error))
      else asked.resolve(event.data.edited ?? event.data.imported ?? event.data.addable)
      return
    }
    const done = running
    if (!done || done.id !== event.data.id) return
    clearTimeout(done.timer)
    running = undefined
    settleRun(done.record, event.data.solid ? 'made' : 'failed')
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
      settleRun(done.record, 'failed')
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
    settleRun(done.record, 'stopped')
    stopWorker()
    const error = new Error(
      `The script ran for more than ${longest / 1000} seconds and was stopped`,
    )
    for (const { reject } of done.settle) reject(error)
    pump()
  }, longest)
  running = { ...waiting, id, timer, record: logRun(waiting.lane, waiting.key) }
  worker.postMessage({ id, part: waiting.part })
}

async function runInProcess(part: Part): Promise<PartSolid> {
  const { ensureCadrsWasm } = await import('@/lib/spatial-xanadu/cadrs-wasm')
  if (!(await ensureCadrsWasm())) throw new Error('The CAD kernel did not load')
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  if (part.cadrs || !part.script.trim()) {
    const { loadStudio, studioSolidWith } = await import('./studio')
    return studioSolidWith(await loadStudio(), wasm.cadrs_featurescript_step, part)
  }
  return solidWith(wasm.cadrs_run_featurescript_json, part, wasm.cadrs_read_features_json)
}

/** What an edit of a part's document gives: the document, and the feature it added. */
export type StudioEdited = { cadrs: PartCadrs; added: string | null }

function askWorker<T>(message: Record<string, unknown>): Promise<T> {
  worker ??= startWorker()
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    calls.set(id, { resolve: resolve as (value: unknown) => void, reject })
    worker!.postMessage({ id, ...message })
  })
}

/** The part with an edit of its CADrs document (made first when it has none). */
export async function editPartStudio(part: Part, edit: StudioEdit): Promise<StudioEdited> {
  if (typeof Worker !== 'undefined') return askWorker<StudioEdited>({ edit: { part, edit } })
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  const { loadStudio, studioEditWith } = await import('./studio')
  return studioEditWith(await loadStudio(), wasm.cadrs_featurescript_step, part, edit)
}

let addable: Promise<Array<StudioAddable>> | undefined

/** The features CADrs's Part Studio can add, as studio/ lists them. */
export function studioAddable(): Promise<Array<StudioAddable>> {
  addable ??= (async () => {
    if (typeof Worker !== 'undefined') return askWorker<Array<StudioAddable>>({ addable: true })
    const { loadStudio } = await import('./studio')
    return JSON.parse((await loadStudio()).addable()) as Array<StudioAddable>
  })()
  addable.catch(() => {
    addable = undefined
  })
  return addable
}

/** A part made from a CAD file: its CADrs document imports the file. */
export async function partFromFile(fileName: string, bytes: Uint8Array): Promise<Part> {
  if (typeof Worker !== 'undefined') return askWorker<Part>({ import: { fileName, bytes } })
  const { importedPartWith, loadStudio } = await import('./studio')
  return importedPartWith(await loadStudio(), fileName, bytes)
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
    const record = logRun(lane, key)
    return runInProcess(part).then(
      (solid) => {
        settleRun(record, 'made')
        return keep(key, solid)
      },
      (error: unknown) => {
        settleRun(record, 'failed')
        throw error
      },
    )
  }
  return new Promise((resolve, reject) => {
    const waiting = queue.get(lane)
    if (waiting && waiting.key === key) waiting.settle.push({ resolve, reject })
    else {
      // What the replaced request's callers wait for is this newer part.
      const settle = [...(waiting?.settle ?? []), { resolve, reject }]
      queue.set(lane, { key, lane, part, settle })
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
