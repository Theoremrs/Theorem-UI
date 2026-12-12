// SOURCING: window.open and window.postMessage between this page and the CADrs app's page
// (cadrs-app/web/theorem.js, served at /cadrs), both on this origin; spatial/ for the part's
// STEP; lib/patch/part-cadrs for what a save becomes. Hand-rolled: the handshake is ours.
//
// A part opens in the CADrs app only when a person asks (the dossier's CADrs). The app runs
// in a window of its own on the part: it asks for the part when it is ready, and hands back
// the document each time the app saves it. A save lands on the part whether or not its
// dossier is still open: the canvas node that holds the part takes it when it is there, and
// one that comes back later takes what arrived while it was away. The link to the window
// outlives a reload of this page (sessionStorage): the window keeps its opener, and its
// saves still find the part.
import { useEffect, useRef } from 'react'
import { runRequest, scriptKey } from './part'
import type { Part, PartCadrs } from './part'
import { CADRS_PATH, cadrsBlobs, cadrsOf } from './part-cadrs'

type Session = {
  token: string
  /** The app's window; after a reload of this page, the one its next message comes from. */
  window: Window | null
  /** The part as the node now holds it (after a reload, once the node is back). */
  part: Part | null
  name: string
  /** `scriptKey` of the output the app was handed. */
  base: string
  /** The app asked for the part before the node was back to give it. */
  asked: boolean
}

const KEPT = 'theorem-cadrs:sessions'

/** One CADrs window per part, by the key of the node that holds it. */
const sessions = new Map<string, Session>(kept())
const takers = new Map<string, (cadrs: PartCadrs) => void>()
const waiting = new Map<string, PartCadrs>()

function kept(): Array<[string, Session]> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEPT) ?? '[]') as Array<
      [string, { token: string; name: string; base: string }]
    >
    return saved.map(([key, { token, name, base }]) => [
      key,
      { token, name, base, window: null, part: null, asked: false },
    ])
  } catch {
    return []
  }
}

function keep() {
  try {
    sessionStorage.setItem(
      KEPT,
      JSON.stringify(
        [...sessions].map(([key, { token, name, base }]) => [key, { token, name, base }]),
      ),
    )
  } catch {
    // Without sessionStorage the link lasts as long as this page.
  }
}

async function partStep(part: Part): Promise<Uint8Array> {
  const { ensureCadrsWasm } = await import('@/lib/spatial-xanadu/cadrs-wasm')
  if (!(await ensureCadrsWasm())) throw new Error('The CAD kernel did not load')
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  return wasm.cadrs_featurescript_step(JSON.stringify(runRequest(part)))
}

async function handOver(session: Session) {
  const { token, part, window: app } = session
  if (!app) return
  if (!part) {
    session.asked = true
    return
  }
  session.asked = false
  try {
    const step = await partStep(part)
    session.base = scriptKey(part)
    keep()
    app.postMessage(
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
    app.postMessage(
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
    if (session.token !== data.token) continue
    if (!session.window && event.source) session.window = event.source as Window
    if (event.source !== session.window) return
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
  const open = sessions.get(key)
  const live = open?.window && !open.window.closed ? open.window : null
  if (open && live && open.base === scriptKey(part)) {
    open.part = part
    live.focus()
    return
  }
  // A window on an earlier output of the script (its saves are all in) opens again on the
  // part as it is now; otherwise a new window.
  const token = crypto.randomUUID()
  const url = `${CADRS_PATH}index.html?quick-start&part=${encodeURIComponent(token)}`
  let opened = live
  if (opened) {
    opened.location.replace(url)
    opened.focus()
  } else opened = window.open(url, `cadrs-${token}`)
  if (!opened) return
  sessions.set(key, { token, window: opened, part, name, base: scriptKey(part), asked: false })
  keep()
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
    if (!session) return
    session.part = part
    if (session.asked) void handOver(session)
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

if (typeof window !== 'undefined') addEventListener('message', onMessage)
