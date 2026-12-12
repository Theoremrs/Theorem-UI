// SOURCING: window.open and window.postMessage between this page and the CADrs app's page
// (cadrs-app/web/theorem.js, served at /cadrs), both on this origin; spatial/ for the part's
// STEP; lib/patch/part-cadrs for what a save becomes. Hand-rolled: the handshake is ours.
//
// A part opens in the CADrs app only when a person asks (the dossier's CADrs). The app runs
// in a window of its own on the part: it asks for the part when it is ready, and hands back
// the document each time the app saves it. A save lands on the part whether or not its
// dossier is still open: the canvas node that holds the part takes it when it is there, and
// one that comes back later takes what arrived while it was away.
import { useEffect, useRef } from 'react'
import { runRequest, scriptKey } from './part'
import type { Part, PartCadrs } from './part'
import { CADRS_PATH, cadrsBlobs, cadrsOf } from './part-cadrs'

type Session = {
  token: string
  window: Window
  /** The part as the node now holds it. */
  part: Part
  name: string
  /** `scriptKey` of the output the app was handed. */
  base: string
}

/** One CADrs window per part, by the key of the node that holds it. */
const sessions = new Map<string, Session>()
const takers = new Map<string, (cadrs: PartCadrs) => void>()
const waiting = new Map<string, PartCadrs>()
let listening = false

async function partStep(part: Part): Promise<Uint8Array> {
  const { ensureCadrsWasm } = await import('@/lib/spatial-xanadu/cadrs-wasm')
  if (!(await ensureCadrsWasm())) throw new Error('The CAD kernel did not load')
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  return wasm.cadrs_featurescript_step(JSON.stringify(runRequest(part)))
}

async function handOver(session: Session) {
  const { token, part } = session
  try {
    const step = await partStep(part)
    session.base = scriptKey(part)
    session.window.postMessage(
      {
        type: 'theorem-cadrs:part',
        token,
        name: session.name,
        step,
        cadrs: part.cadrs
          ? { document: part.cadrs.document, blobs: cadrsBlobs(part.cadrs) }
          : null,
      },
      location.origin,
    )
  } catch (error) {
    session.window.postMessage(
      {
        type: 'theorem-cadrs:problem',
        token,
        message: error instanceof Error ? error.message : String(error),
      },
      location.origin,
    )
  }
}

function deliver(key: string, cadrs: PartCadrs) {
  const take = takers.get(key)
  if (take) take(cadrs)
  else waiting.set(key, cadrs)
}

function onMessage(event: MessageEvent) {
  if (event.origin !== location.origin) return
  const data = event.data as
    | {
        type?: unknown
        token?: unknown
        document?: unknown
        blobs?: unknown
        step?: unknown
        problem?: unknown
      }
    | null
  if (!data || typeof data.type !== 'string' || !data.type.startsWith('theorem-cadrs:')) return
  for (const [key, session] of sessions) {
    if (session.token !== data.token || event.source !== session.window) continue
    if (data.type === 'theorem-cadrs:ready') void handOver(session)
    else if (data.type === 'theorem-cadrs:saved' && typeof data.document === 'string')
      deliver(
        key,
        cadrsOf(
          {
            document: data.document,
            blobs: Array.isArray(data.blobs) ? (data.blobs as Array<[string, Uint8Array]>) : [],
            step: data.step instanceof Uint8Array ? data.step : null,
            problem: typeof data.problem === 'string' ? data.problem : null,
          },
          session.base,
        ),
      )
    return
  }
}

/**
 * Opens the CADrs app on a part, in a window of its own, or brings its window forward when
 * it is already open. `key` names the node that holds the part.
 */
export function openInCadrs(key: string, part: Part, name: string) {
  if (!listening) {
    addEventListener('message', onMessage)
    listening = true
  }
  const open = sessions.get(key)
  if (open && !open.window.closed) {
    open.part = part
    open.window.focus()
    return
  }
  const token = crypto.randomUUID()
  const url = `${CADRS_PATH}index.html?quick-start&part=${encodeURIComponent(token)}`
  const opened = window.open(url, `cadrs-${token}`)
  if (!opened) return
  sessions.set(key, { token, window: opened, part, name, base: scriptKey(part) })
}

/**
 * Takes the CADrs app's saves of the part `key` names while the component that holds it is
 * mounted, and keeps the session handing the app the part as it is now.
 */
export function useCadrsSaves(key: string, part: Part, take: (cadrs: PartCadrs) => void) {
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
    const session = sessions.get(key)
    if (session) session.part = part
  })
  useEffect(() => {
    const taker = (cadrs: PartCadrs) => latest.current(cadrs)
    takers.set(key, taker)
    const arrived = waiting.get(key)
    if (arrived) {
      waiting.delete(key)
      taker(arrived)
    }
    return () => {
      if (takers.get(key) === taker) takers.delete(key)
    }
  }, [key])
}
