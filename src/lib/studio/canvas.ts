// SOURCING: zustand/vanilla. The design canvas beside one editing session
// (./session.ts). The canvas edits a copy with an undo of its own; Apply puts the
// copy into the session as one step. It says nothing when it changes, so its
// status is what tells: a generation and a revision, which move with the document.
import { createStore } from 'zustand/vanilla'
import type { CanvasHears, CanvasPort, CanvasStatus } from './canvas-frame'
import { designText, layers, readDesign } from './design'
import type { Design } from './design'
import type { Session } from './session'
import { canvasWork } from './store'

export interface CanvasState {
  status: 'opening' | 'ready' | 'gone'
  /** It holds work that is not applied. */
  dirty: boolean
  /** The layers chosen in it that the design still has. */
  selection: ReadonlyArray<string>
  /** Work kept from before was put back. */
  recovered: boolean
  /** The design changed outside while the canvas held work: the person says which stays. */
  behind: boolean
  problem?: string
  /** False when this device would not keep the unapplied work. */
  kept: boolean
}

/** Opens an editor and answers what to talk to it with. `leaving` ends one that is still opening too. */
export type OpenCanvas = (on: CanvasHears, leaving: AbortSignal) => Promise<CanvasPort>

const KEEP_MS = 700
const stamp = ({ generation, revision }: CanvasStatus) => `${generation}/${revision}`
const why = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createCanvas(session: Session, open: OpenCanvas, leave: () => void = () => {}) {
  const start: CanvasState = { status: 'opening', dirty: false, selection: [], recovered: false, behind: false, kept: true }
  const store = createStore<CanvasState>(() => start)
  const { getState, setState } = store
  let port: CanvasPort | undefined
  let here: AbortController | undefined
  let turn = 0
  let now: CanvasStatus | undefined
  const standing = () => now && stamp(now)
  /** The canvas's document as it was last the same as the session's. */
  let level: string | undefined
  /** What the editor wrote then: its revision stands still while words are typed. */
  let levelText: string | undefined
  /** What the editor was last handed or last drew whole. */
  let drawn: string | undefined
  /** The design the canvas was last given or last gave. */
  let shared: Design | undefined
  /** Set while a document is being put in: what its status says then is not the person's work. */
  let placing = false
  let keeping: ReturnType<typeof setTimeout> | undefined

  const keep = async () => {
    if (!port || !getState().dirty) return
    if (now?.editing) return keepSoon()
    try {
      const text = await port.call('snapshot')
      if (getState().dirty) setState({ kept: canvasWork.keep(session.id, String(text)) })
    } catch {
      // It stopped, or was mid-gesture: what was kept before stands.
    }
  }
  const keepSoon = () => {
    clearTimeout(keeping)
    keeping = setTimeout(() => void keep(), KEEP_MS)
  }

  /**
   * Words are done. The editor's revision moved at their first letter only, and at the
   * pin it draws its picture of that moment again. Handing the document back gives it a
   * revision of its own: the words are drawn, and count as not applied.
   */
  async function wordsDone() {
    if (!port) return
    try {
      const text = String(await port.call('snapshot'))
      if (text === drawn || text === levelText) return
      drawn = text
      await port.call('apply_shared', text)
    } catch {
      // It stopped, which it says itself.
    }
  }

  const heard = (status: CanvasStatus) => {
    const moved = !now || stamp(now) !== stamp(status)
    const done = now?.editing && !status.editing
    now = status
    if (placing) return
    if (done) void wordsDone()
    const dirty = level === undefined || stamp(status) !== level
    if (dirty && moved) keepSoon()
    const before = getState()
    const same = before.selection.length === status.selection.length && before.selection.every((id, at) => id === status.selection[at])
    if (before.dirty !== dirty || !same) setState({ dirty, ...(!same && { selection: status.selection }) })
  }

  /** The status after a call, asked for rather than waited for. */
  const settle = async () => {
    // Every call is answered before the status it leaves; the next status is the one that counts.
    for (let left = 40; left && !now; left--) await new Promise((again) => setTimeout(again, 25))
  }

  /** Puts a document in, and counts it as level with the session. */
  async function place(design: Design, how: 'open' | 'apply_shared') {
    if (!port) return
    placing = true
    now = undefined
    try {
      await port.call(how, designText(design))
      await settle()
      shared = design
      level = standing()
      drawn = levelText = String(await port.call('snapshot'))
      canvasWork.drop(session.id)
      setState({ dirty: false, behind: false, problem: undefined })
    } finally {
      placing = false
    }
  }

  async function begin() {
    const mine = ++turn
    here?.abort()
    here = new AbortController()
    port?.close()
    port = undefined
    now = level = undefined
    setState(start)
    try {
      const opened = await open({
        status: (status) => mine === turn && heard(status),
        gone: (reason) => {
          if (mine !== turn) return
          clearTimeout(keeping)
          setState({ status: 'gone', problem: reason })
        },
        save: () => mine === turn && void apply(),
        leave: () => mine === turn && leave(),
      }, here.signal)
      if (mine !== turn) return opened.close()
      port = opened
      const work = canvasWork.read(session.id)
      await place(session.store.getState().held.design, 'open')
      // The panel beside it lists the layers already, and the room is the design's.
      await port.call('fit_panel', false, true).catch(() => {})
      if (mine !== turn) return
      let recovered = false
      if (work !== undefined)
        try {
          readDesign(work)
          // On top of what is saved, so it is the person's unapplied work and the canvas can undo it.
          await port.call('apply_shared', work)
          recovered = true
          canvasWork.keep(session.id, work)
        } catch {
          canvasWork.drop(session.id)
        }
      setState({ status: 'ready', recovered, ...(recovered && { dirty: true }) })
    } catch (error) {
      if (mine === turn) setState({ status: 'gone', problem: why(error) })
    }
  }

  /** Puts the canvas's document into the session, as one step that can be undone there. */
  async function apply() {
    if (!port || getState().status !== 'ready') return false
    try {
      const at = standing()
      const text = String(await port.call('snapshot'))
      const design = readDesign(text)
      // Set first: the session tells of the change as it is made.
      shared = design
      const put = session.apply((held) => ({ ...held, design }))
      session.settle()
      if (!put) {
        setState({ problem: session.store.getState().problem })
        return false
      }
      level = at
      levelText = text
      canvasWork.drop(session.id)
      // Drawn on while it was being read: that part is still not applied.
      setState({ dirty: standing() !== at, behind: false, recovered: false, problem: undefined })
      return true
    } catch (error) {
      setState({ problem: `Not applied. ${why(error)}` })
      return false
    }
  }

  // The panel's own fields, an undo there and an accepted alternative change the same design.
  const unhear = session.store.subscribe(({ held }) => {
    if (held.design === shared || getState().status !== 'ready') return
    if (getState().dirty) setState({ behind: true })
    else void place(held.design, 'apply_shared').catch((error: unknown) => setState({ problem: why(error) }))
  })

  return {
    store,
    begin,
    apply,
    /** Drops what the canvas holds for what the session has. */
    async takeSession() {
      await place(session.store.getState().held.design, 'apply_shared').catch((error: unknown) => setState({ problem: why(error) }))
      setState({ recovered: false })
    },
    /** Chooses layers in the canvas, by the design's ids. */
    async choose(ids: ReadonlyArray<string>) {
      if (!port || !now || getState().status !== 'ready') return
      if (ids.length === now.selection.length && ids.every((id, at) => id === now!.selection[at])) return
      const known = new Set([...layers(session.store.getState().held.design)].map(({ layer }) => layer.id))
      await port.call('follow_selection', now.pageIndex, JSON.stringify(ids.filter((id) => known.has(id)))).catch(() => {})
    },
    dark: (on: boolean) => port?.call('set_theme', on).catch(() => {}),
    fit: () => port?.call('fit_panel', false, false).catch(() => {}),
    focus: () => port?.focus(),
    /** Keeps what is not applied, then lets the editor go. */
    async close() {
      clearTimeout(keeping)
      await keep()
      turn++
      unhear()
      here?.abort()
      port?.close()
      port = undefined
    },
  }
}
export type Canvas = ReturnType<typeof createCanvas>
