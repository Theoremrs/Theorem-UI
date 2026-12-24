// SOURCING: zustand/vanilla, one store for one native document an interface
// binds. Graphene (./graphene.ts) owns the document, its history and its
// pictures; this holds what the person is trying and the revision they see.
//
// Setting a value asks for a look at it and writes nothing. Apply writes the one
// that was looked at. When the document has moved, nothing is applied and no
// input is looked for under another name: the person says whether to go on.
import { createStore } from 'zustand/vanilla'
import type { Control, ControlTarget } from './contract'
import { isNative, valueProblem } from './contract'
import { NativeRefused, isAway, isGone } from './graphene'
import type { Graphene, NativeInput, NativeOutput, NativePreview, NativeRender } from './graphene'
import { isShut } from './runner'

export type NativeTarget = Extract<ControlTarget, { kind: 'nativeInput' }>
const isInput = (one: Control): one is Control & { target: NativeTarget } => one.target.kind === 'nativeInput'

/** The documents an interface's controls read or set. */
export const nativeDocuments = (controls: ReadonlyArray<Control>) => [
  ...new Set(
    controls.filter(isNative).map(({ target }) => (target as NativeTarget).documentId),
  ),
]

export interface NativeState {
  status: 'opening' | 'ready' | 'looking' | 'applying' | 'restoring'
  /** The revision on screen. Everything here is of this one. */
  revision?: string
  /** What the revision holds, by control. */
  saved: Readonly<Record<string, unknown>>
  /** What the person set and has not applied, by control. */
  drafts: Readonly<Record<string, unknown>>
  /** The accepted picture of `revision`. */
  render?: NativeRender
  /** A look at the drafts, with what they change. */
  look?: NativePreview
  /** Why the picture may not be what the values say. */
  stale?: string
  /** The `.graphite` file, by its digest, while the engine that opens it is away. */
  source?: string
  problem?: string
  /** What did not get done, to be asked for again as it was. */
  undone?: 'open' | 'look' | 'apply' | 'restore'
  /** Someone else's revision: nothing is applied until the person has seen it. */
  moved?: string
  /** Why a control cannot be used, by its id. */
  broken: Readonly<Record<string, string>>
  /** The revision an apply replaced, while it is still the last thing that happened. */
  before?: string
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const why = (error: unknown) => (error instanceof Error ? error.message : String(error))
const WAIT_MS = 180

export function createNative(
  documentId: string,
  controls: () => ReadonlyArray<Control>,
  port: Graphene,
  output: () => NativeOutput = () => ({ format: 'png', width: 1200 }),
  onShut?: (error: unknown) => void,
) {
  const store = createStore<NativeState>(() => ({ status: 'opening', saved: {}, drafts: {}, broken: {} }))
  const { getState, setState } = store
  const mine = () =>
    controls()
      .filter(isInput)
      .filter(({ target }) => target.documentId === documentId)
  let stopped = false
  let inputs: ReadonlyArray<NativeInput> = []
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Counts what was asked for, so an answer to an earlier question is dropped. */
  let asked = 0
  const isOver = (turn: number) => stopped || turn !== asked
  /** An apply or restore that got no answer: only the same one is sent again. */
  let unanswered: { id: string; key: string } | undefined
  const keyFor = (id: string) => (unanswered?.id === id ? unanswered : (unanswered = { id, key: crypto.randomUUID() })).key

  /** Each control's input by its own address. One that changed shape is not used. */
  const read = () => {
    const saved: Record<string, unknown> = {}
    const broken: Record<string, string> = {}
    for (const { id, target } of mine()) {
      const found = inputs.find((one) => one.nodeId === target.nodeId && one.inputIndex === target.inputIndex)
      if (!found) broken[id] = 'This input is no longer in the drawing.'
      else if (found.schema !== target.schema) broken[id] = 'This input changed shape since it was bound.'
      else saved[id] = found.value
    }
    return { saved, broken }
  }

  const edits = () => {
    const { drafts, broken } = getState()
    return mine().flatMap(({ id, target: { nodeId, inputIndex, schema } }) =>
      id in drafts && !(id in broken) ? [{ nodeId, inputIndex, schema, value: drafts[id] }] : [],
    )
  }
  const problems = () => {
    const { drafts } = getState()
    return Object.fromEntries(
      mine().flatMap((one) => {
        const problem = one.id in drafts ? valueProblem(one, drafts[one.id]) : undefined
        return problem ? [[one.id, problem]] : []
      }),
    )
  }

  const failed = (error: unknown, undone: NonNullable<NativeState['undone']>) => {
    if (error instanceof NativeRefused && error.code === 'graphene_revision_conflict')
      return setState({ status: 'ready', moved: error.current ?? 'unknown', look: undefined, problem: why(error), undone })
    if (isShut(error)) {
      inputs = []
      unanswered = undefined
      clearTimeout(timer)
      setState({
        status: 'ready',
        problem: why(error),
        undone,
        render: undefined,
        look: undefined,
        stale: undefined,
        source: undefined,
        saved: {},
        drafts: {},
        revision: undefined,
        before: undefined,
        moved: undefined,
        broken: {},
      })
      onShut?.(error)
      return
    }
    setState({
      status: 'ready',
      problem: why(error),
      undone,
      // The last picture stays, and says it is not of what was asked.
      ...(isAway(error) && { stale: 'This is the last picture that could be drawn.' }),
    })
  }

  /** With no engine, what Theorem keeps of the document is still the person's: its last picture and its source. */
  async function recover(turn: number) {
    const held = await port.kept(documentId).catch(() => undefined)
    if (!held || isOver(turn)) return
    setState(({ render }) => ({ source: held.archive, render: render ?? held.render ?? undefined }))
  }

  async function look() {
    const { revision, moved } = getState()
    const wanted = edits()
    if (!revision || moved || !wanted.length || Object.keys(problems()).length) return
    const turn = ++asked
    setState({ status: 'looking', problem: undefined })
    try {
      const seen = await port.preview(documentId, revision, wanted, output())
      if (isOver(turn)) return
      setState({ status: 'ready', look: seen, stale: undefined })
    } catch (error) {
      if (!isOver(turn)) failed(error, 'look')
    }
  }

  async function open(revision?: string) {
    const turn = ++asked
    clearTimeout(timer)
    setState({ status: 'opening', problem: undefined })
    try {
      const seen = await port.inspect(documentId, revision)
      if (isOver(turn)) return
      inputs = seen.inputs
      const { saved, broken } = read()
      const drafts = Object.fromEntries(
        Object.entries(getState().drafts).filter(([id, value]) => id in saved && !same(saved[id], value)),
      )
      const again = seen.revision === getState().revision
      setState({
        revision: seen.revision,
        saved,
        broken,
        drafts,
        look: undefined,
        moved: undefined,
        ...(!again && { before: undefined }),
      })
      const shown = await port.render(documentId, seen.revision, output())
      if (isOver(turn)) return
      setState({ status: 'ready', render: shown.render, stale: undefined, source: undefined })
      if (Object.keys(drafts).length) await look()
    } catch (error) {
      if (isOver(turn)) return
      failed(error, 'open')
      if (isAway(error)) await recover(turn)
    }
  }

  /** Takes the revision a write answered with as what is on screen. */
  const settle = (revision: string, render: NativeRender | null | undefined, over: Partial<NativeState>) => {
    unanswered = undefined
    setState({
      status: 'ready',
      revision,
      look: undefined,
      problem: undefined,
      moved: undefined,
      stale: render ? undefined : 'This is the last picture that could be drawn.',
      ...(render && { render }),
      ...over,
    })
  }

  return {
    documentId,
    store,
    open,
    /** The interface's controls changed: what they show is read from the revision already held. */
    adopt() {
      if (getState().revision) setState((s) => ({ ...read(), drafts: s.drafts }))
    },
    look,
    problems,
    /** A value to look at. The document keeps its own until it is applied. */
    set(id: string, value: unknown) {
      const { saved, drafts, broken, status } = getState()
      if (id in broken || !(id in saved) || status === 'applying' || status === 'restoring') return
      const { [id]: _, ...rest } = drafts
      const next = same(saved[id], value) ? rest : { ...rest, [id]: value }
      // A look at other values is not a look at these.
      asked++
      setState({ drafts: next, look: undefined, problem: undefined, status: 'ready' })
      clearTimeout(timer)
      if (Object.keys(next).length) timer = setTimeout(() => void look(), WAIT_MS)
    },
    /** Writes exactly what was looked at, onto the revision it was looked at on. */
    async apply() {
      const { look: seen, revision, status, drafts, saved } = getState()
      if (!seen || !revision || status !== 'ready') return
      const { archive } = seen.candidate
      const turn = ++asked
      const write = () => port.commit(documentId, revision, archive, keyFor(`commit/${archive}`), output())
      setState({ status: 'applying', problem: undefined })
      try {
        const done = await write().catch(async (error: unknown) => {
          if (!isGone(error) || isOver(turn)) throw error
          // The look was let go since: made again, it is written only if it is the one that was seen.
          const again = await port.preview(documentId, revision, edits(), output())
          if (isOver(turn)) return undefined
          if (again.candidate.archive === archive) return write()
          setState({ status: 'ready', look: again })
          return undefined
        })
        if (!done || isOver(turn)) return
        inputs = inputs.map((one) => {
          const edit = edits().find((e) => e.nodeId === one.nodeId && e.inputIndex === one.inputIndex)
          return edit ? { ...one, value: edit.value } : one
        })
        settle(done.revision, done.render ?? seen.render, { saved: { ...saved, ...drafts }, drafts: {}, before: revision })
      } catch (error) {
        if (!isOver(turn)) failed(error, 'apply')
      }
    },
    /** Lets go of what was tried. The document was not written, so nothing here waits. */
    discard() {
      const { look: seen } = getState()
      // A look nobody lets go of goes by itself, in a day.
      if (seen) void port.discard(documentId, seen.candidate.archive).catch(() => {})
      asked++
      clearTimeout(timer)
      setState({ drafts: {}, look: undefined, problem: undefined, status: 'ready' })
    },
    /** Puts the revision before the last apply back, as a new one. */
    async restore() {
      const { before, revision, status } = getState()
      if (!before || !revision || status !== 'ready') return
      const turn = ++asked
      setState({ status: 'restoring', problem: undefined })
      try {
        const done = await port.restore(documentId, revision, before, keyFor(`restore/${revision}/${before}`), output())
        if (isOver(turn)) return
        settle(done.revision, done.render, { drafts: {}, before: undefined })
        await open(done.revision)
      } catch (error) {
        if (!isOver(turn)) failed(error, 'restore')
      }
    },
    /** Asks again for what did not get done: the same apply, not another. */
    retry() {
      const { undone } = getState()
      return undone === 'apply' ? this.apply() : undone === 'restore' ? this.restore() : undone === 'look' ? look() : open()
    },
    /** The document's head is now `revision`, by whoever moved it. */
    follow(revision: string) {
      const now = getState()
      if (!now.revision || revision === now.revision || now.status === 'applying' || now.status === 'restoring') return
      if (Object.keys(now.drafts).length)
        setState({ moved: revision, look: undefined, problem: 'The drawing was changed somewhere else.' })
      else void open()
    },
    /** Clears cached private drawing state when access is revoked or the session ends. */
    forget() {
      asked++
      clearTimeout(timer)
      inputs = []
      unanswered = undefined
      setState({
        status: 'ready',
        revision: undefined,
        saved: {},
        drafts: {},
        render: undefined,
        look: undefined,
        stale: undefined,
        source: undefined,
        problem: undefined,
        undone: undefined,
        moved: undefined,
        broken: {},
        before: undefined,
      })
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
export type Native = ReturnType<typeof createNative>

/** What a control shows: what the person set, or what the document holds. */
export const nativeValue = ({ drafts, saved }: NativeState, id: string) => (id in drafts ? drafts[id] : saved[id])
