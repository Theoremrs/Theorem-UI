// SOURCING: zustand/vanilla. One editing session of one interface: what is on
// screen, what it was opened from, and its history. The graph keeps a history of
// its own (lib/program/store.ts), and so do a page and a native document; undo
// here never reaches them, runs anything or takes back a run.
import { createStore } from 'zustand/vanilla'
import type { Change } from './compare'
import { changedSince, changesFrom, conflictsIn, undone, withChanges } from './compare'
import type { StudioInterface } from './interface'
import { InterfaceConflict, interfaceDrafts } from './store'
import type { InterfaceStore, SavedAt } from './store'

const MOST_STEPS = 60

/** Another way this could be, made from one baseline and shown beside it. */
export interface Candidate {
  id: string
  name: string
  /** Who made it: a person, or Theo for the picks it names. */
  from: 'person' | 'theo'
  held: StudioInterface
  changes: Array<Change>
}

export interface Review {
  baseline: StudioInterface
  candidates: Array<Candidate>
}

/** What a review put in, kept so exactly that can be taken out again. */
export interface Accepted {
  changes: Array<Change>
  at: number
}

export interface SessionState {
  held: StudioInterface
  /** The head it was opened from or last saved to. */
  base?: SavedAt
  past: Array<StudioInterface>
  future: Array<StudioInterface>
  /** The gesture the last step belongs to; its later changes join that step. */
  gesture?: string
  dirty: boolean
  saving: boolean
  problem?: string
  /** Someone saved since: what is there now, to rebase onto or to leave. */
  conflict?: SavedAt
  /** False when this device would not keep the draft. */
  kept: boolean
  review?: Review
  accepted?: Accepted
}

/** Why a save failed, in words: a service that gave no reason is not quoted by its status alone. */
const notSaved = (error: unknown) => {
  const said = error instanceof Error ? error.message : String(error)
  const why = /^http_\d+$/.test(said) ? `Theorem answered ${said.slice(5)} and gave no reason.` : said
  return error instanceof InterfaceConflict ? why : `Not saved. ${why} Your changes are kept here.`
}

export function createSession(
  id: string,
  opened: { held: StudioInterface; base?: SavedAt },
  store: InterfaceStore,
) {
  const draft = interfaceDrafts.read(id)
  const session = createStore<SessionState>(() => ({
    // Work this device kept is what the person was looking at.
    held: draft?.held ?? opened.held,
    base: draft ? draft.base : opened.base,
    past: [],
    future: [],
    dirty: draft !== undefined,
    saving: false,
    kept: true,
  }))
  const { getState, setState } = session

  const show = (held: StudioInterface, over: Partial<SessionState> = {}) =>
    setState({
      held,
      dirty: true,
      problem: undefined,
      kept: interfaceDrafts.keep(id, { held, base: getState().base }),
      ...over,
    })

  const session_ = {
    id,
    store: session,
    /** One step of history. Changes that share a `gesture` are one step, such as a drag. */
    apply(change: (held: StudioInterface) => StudioInterface, gesture?: string) {
      const { held, past, gesture: last } = getState()
      let next: StudioInterface
      try {
        next = change(held)
      } catch (error) {
        setState({ problem: error instanceof Error ? error.message : String(error) })
        return false
      }
      if (next === held) return true
      const joins = gesture !== undefined && gesture === last && past.length > 0
      show(next, {
        past: joins ? past : [...past, held].slice(-MOST_STEPS),
        future: [],
        gesture,
      })
      return true
    },
    /** The gesture is over: the next change is a step of its own. */
    settle: () => setState({ gesture: undefined }),
    undo() {
      const { held, past, future } = getState()
      const before = past.at(-1)
      if (before) show(before, { past: past.slice(0, -1), future: [held, ...future], gesture: undefined })
    },
    redo() {
      const { held, past, future } = getState()
      const [after, ...rest] = future
      if (after) show(after, { past: [...past, held], future: rest, gesture: undefined })
    },
    /** Saves what is on screen over what it was opened from. */
    async save(): Promise<SavedAt | undefined> {
      const { held, base, saving } = getState()
      if (saving) return undefined
      setState({ saving: true, problem: undefined })
      try {
        const saved = await store.save(id, held, base)
        // Edited while it was saving: that is still a draft, now from the new head.
        const moved = getState().held !== held
        if (moved) interfaceDrafts.keep(id, { held: getState().held, base: saved })
        else interfaceDrafts.drop(id)
        setState({ saving: false, base: saved, dirty: moved, conflict: undefined })
        return saved
      } catch (error) {
        setState({
          saving: false,
          problem: notSaved(error),
          ...(error instanceof InterfaceConflict && { conflict: error.current }),
        })
        return undefined
      }
    },
    /**
     * Puts this draft's own changes on top of what someone else saved. Where
     * both changed one thing nothing is written, and the answer names it.
     */
    async rebase(): Promise<Array<string>> {
      const { held, base, conflict } = getState()
      if (!conflict || !base) return []
      const [ancestor, theirs] = await Promise.all(
        [base.digest, conflict.digest].map(async (digest) => store.edit(await store.read(digest))),
      )
      const mine = changesFrom(ancestor!, held)
      const clashes = conflictsIn([...changesFrom(ancestor!, theirs!), ...mine])
      if (clashes.length) return [...new Set(clashes.map(({ name }) => name))]
      const next = withChanges(theirs!, mine)
      setState({ base: conflict, conflict: undefined })
      show(next, { past: [...getState().past, held], future: [] })
      return []
    },
    /** Leaves this draft for what is saved now. */
    async reload(): Promise<void> {
      const at = await store.head(id)
      if (!at) return
      const held = await store.edit(await store.read(at.digest))
      interfaceDrafts.drop(id)
      setState({
        held,
        base: at,
        past: [],
        future: [],
        dirty: false,
        conflict: undefined,
        problem: undefined,
        review: undefined,
      })
    },
    /** Shows another version beside what is on screen. Nothing changes until it is taken. */
    propose(name: string, change: (held: StudioInterface) => StudioInterface, from: Candidate['from'] = 'person') {
      const { held, review } = getState()
      // Every candidate of a review starts from one baseline.
      const baseline = review?.baseline ?? held
      const next = change(baseline)
      const changes = changesFrom(baseline, next)
      if (!changes.length) throw new Error('That changes nothing.')
      const candidate: Candidate = { id: crypto.randomUUID(), name, from, held: next, changes }
      setState({ review: { baseline, candidates: [...(review?.candidates ?? []), candidate] } })
      return candidate
    },
    /** Takes the chosen changes, from one candidate or several, as one step. */
    accept(taken: ReadonlyArray<Change>): boolean {
      const { review } = getState()
      if (!review || !taken.length) return false
      const done = session_.apply((held) => withChanges(held, taken))
      if (done) setState({ review: undefined, accepted: { changes: [...taken], at: Date.now() } })
      return done
    },
    discard: () => setState({ review: undefined }),
    /**
     * Takes back what the last review put in, and only that. Something changed
     * again since is left as it is and named.
     */
    restore(): Array<string> {
      const { held, accepted } = getState()
      if (!accepted) return []
      const newer = new Set(changedSince(held, accepted.changes).map(({ key }) => key))
      const back = accepted.changes.filter(({ key }) => !newer.has(key))
      if (back.length) session_.apply((now) => withChanges(now, undone(back)))
      setState({ accepted: undefined })
      return accepted.changes.filter(({ key }) => newer.has(key)).map(({ on }) => on.name)
    },
  }
  return session_
}

export type Session = ReturnType<typeof createSession>
