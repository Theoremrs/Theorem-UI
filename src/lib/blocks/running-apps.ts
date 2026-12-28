// SOURCING: none: the saved Apps running on this page, each view with its
// frame's end of the bridge, so `app.control` (app-operations.ts) reaches the
// App the person is looking at. A frame is listed from its connection until it
// is unmounted.
//
// One App can be open more than once: its card and its panel, a page that
// places it twice, a saved revision beside the live one. The page issues each
// connected frame a handle of its own, and an operation names the view it is
// for by that handle. A document alone names a view only while it has one
// open. A frame that reloads or mounts again is another view with another
// handle, so what was meant for one view never lands on the next.
import type { FrameConnection } from './executor'
import type { Rpc } from './sandbox/protocol'

/** One open view of an App. */
export interface RunningView {
  /** The handle the page gave this frame. It is never given to another. */
  viewId: string
  documentId: string
  title: string
  /** The revision the frame runs, when its owner knows it. */
  revision?: string
  /** A saved revision shown apart from the live App, whose changes are not kept. */
  pinned?: boolean
  /** What the view is, when it is not an App's frame. */
  kind?: 'interface'
}

/** What a view that is not a frame answers beyond its controls: `studio.*` of `app.control`. */
export type ViewOperation = (
  action: string,
  args: Readonly<Record<string, unknown>>,
) => Promise<unknown>

/** What an operation names: a view, or an App with one view open. */
export interface ViewTarget {
  viewId?: string
  documentId?: string
}

/** The view an operation reaches, or why there is not exactly one. */
export type ResolvedView =
  | { ok: true; view: RunningView; rpc: Rpc; operate?: ViewOperation }
  | {
      ok: false
      code: 'none' | 'ambiguous' | 'expired' | 'mismatch' | 'absent'
      reason: string
    }

interface Running extends RunningView {
  rpc: Rpc
  operate?: ViewOperation
}

const running: Array<Running> = []
/** Views that closed, so a late operation is told so. The oldest are forgotten first. */
const closed = new Map<string, { documentId: string; title: string }>()
const MAX_CLOSED = 200

/** A tracked frame: its handle from the start, and what unlists it. */
export interface TrackedView {
  viewId: string
  untrack: () => void
}

/** Lists `connection`'s frame, or a view of the page's own, as a view of `documentId` once it connects. */
export function trackRunningApp(
  documentId: string,
  title: string,
  connection: Pick<FrameConnection, 'connected'>,
  about: Pick<RunningView, 'revision' | 'pinned' | 'kind'> & {
    operate?: ViewOperation
  } = {},
): TrackedView {
  const viewId = `view-${crypto.randomUUID()}`
  let entry: Running | undefined
  let active = true
  const untrack = () => {
    active = false
    const at = entry ? running.indexOf(entry) : -1
    if (at < 0) return
    running.splice(at, 1)
    closed.set(viewId, { documentId, title })
    if (closed.size > MAX_CLOSED) closed.delete(closed.keys().next().value!)
  }
  void connection.connected.then(
    (rpc) => {
      if (!active) return
      entry = { viewId, documentId, title, ...about, rpc }
      running.push(entry)
    },
    () => {},
  )
  return { viewId, untrack }
}

/**
 * The handle of the view a frame is showing now. A selection belongs to the view
 * it was made in, and a frame that connects again is another view, so the handle
 * is read when the selection arrives, never kept from before. It is an object of
 * its own rather than a React ref so a host built in render can carry it.
 */
export function createViewHandle() {
  let id: string | undefined
  return {
    current: () => id,
    /** As `trackRunningApp`, and the handle follows the frame until it is untracked. */
    track(...args: Parameters<typeof trackRunningApp>): () => void {
      const view = trackRunningApp(...args)
      id = view.viewId
      return () => {
        if (id === view.viewId) id = undefined
        view.untrack()
      }
    },
  }
}

const viewOf = ({ rpc: _, operate: __, ...view }: Running): RunningView => view

/** Each view open on the page, newest first. */
export const runningApps = (): Array<RunningView> =>
  running.toReversed().map(viewOf)

/** A view as a refusal names it, so the next request can name it exactly. */
const described = (view: RunningView) =>
  `${view.viewId} (${view.title}${view.revision ? `, revision ${view.revision}` : ''}${view.pinned ? ', saved copy' : ''}; App ${view.documentId})`

const choices = (views: ReadonlyArray<RunningView>) =>
  views.map(described).join(', ')

/**
 * The one view `target` names. A handle reaches its own view or nothing; an
 * App reaches its view only when it has exactly one open.
 */
export function resolveView(
  { viewId, documentId }: ViewTarget,
  open: ReadonlyArray<Running> = running,
): ResolvedView {
  const reach = (view: Running): ResolvedView => ({
    ok: true,
    view: viewOf(view),
    rpc: view.rpc,
    ...(view.operate && { operate: view.operate }),
  })
  const listed = open.length ? ` Open now: ${choices(open)}.` : ''
  if (viewId) {
    const view = open.find((one) => one.viewId === viewId)
    if (!view) {
      const was = closed.get(viewId)
      return {
        ok: false,
        code: 'expired',
        reason: `View ${viewId}${was ? ` of ${was.title}` : ''} has closed or reloaded, so nothing was done.${listed}`,
      }
    }
    if (documentId && view.documentId !== documentId)
      return {
        ok: false,
        code: 'mismatch',
        reason: `View ${viewId} shows App ${view.documentId}, not ${documentId}.`,
      }
    return reach(view)
  }
  const views = documentId
    ? open.filter((one) => one.documentId === documentId)
    : open
  if (views.length === 1) return reach(views[0]!)
  if (documentId && views.length)
    return {
      ok: false,
      code: 'ambiguous',
      reason: `App ${documentId} is open in ${views.length} views. Name one by viewId: ${choices(views)}.`,
    }
  if (documentId)
    return {
      ok: false,
      code: 'absent',
      reason: `App ${documentId} is not running on the page.${listed}`,
    }
  return open.length
    ? {
        ok: false,
        code: 'ambiguous',
        reason: `Name the view by viewId: ${choices(open)}.`,
      }
    : { ok: false, code: 'none', reason: 'No App is running on the page.' }
}
