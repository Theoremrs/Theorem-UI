// SOURCING: zustand (the shell's existing store library). The open program is one
// document: the definition, its layout and what Theorem last reported about it.
import { create } from 'zustand'
import type {
  CatalogEntry,
  ProcessLiveness,
  ProgramDefinition,
  ProgramEdge,
  JsonValue,
  ProgramNode,
  ProgramPort,
  ProgramRunReceipt,
} from './contracts'
import type { LintDiagnostic } from './compute'
import type { RunProgress } from './media-contracts'
import type {
  CanvasGroup,
  CanvasNote,
  EdgeVerdict,
  LoadedProgram,
  NodeAttachment,
  PendingProposal,
  ProgramLayout,
  Waypoint,
} from './api'
import { validateEdge } from './api'
import { nodeIdFor } from './flow'
import { sinkEffect } from './operations'
import { computeNodeInputSignatures } from './freshness'
import type { RunBasis } from './freshness'
import { declaredParameters } from './parameters'

type Positions = Record<string, { x: number; y: number }>
type Sizes = Record<string, { width: number; height: number }>

/** What whole-program validation last said; `undefined` while Theorem has not answered. */
export type ProgramVerdict =
  | { status: 'valid' }
  | {
      status: 'refused'
      code?: string
      message: string
      nodeIds: Array<string>
    }

const GROUP_PADDING = { top: 48, side: 24 }
const MAX_HISTORY = 40
const HISTORY_COALESCE_MS = 800

type HistorySnapshot = {
  program: ProgramDefinition
  layout: ProgramLayout
  positions: Positions
}

type ProgramDoc = {
  nodeId: string | undefined
  contentId: string | undefined
  program: ProgramDefinition | undefined
  layout: ProgramLayout
  positions: Positions
  selected: string | undefined
  /** Everything selected on the canvas; `selected` is the one program node being inspected. */
  selection: Array<string>
  /** What xyflow measured: it hands measurements back and needs them on each node. */
  sizes: Sizes
  verdict: ProgramVerdict | undefined
  /** Counts changes to the definition itself, which is what validation answers for. */
  definitionRevision: number
  /** The definition revision Theorem last confirmed saving. */
  savedDefinition: number
  proposal: PendingProposal | undefined
  proposalPlaces: Positions
  receipt: ProgramRunReceipt | undefined
  /** Input signatures captured when the receipt's run started (`MM-02`). */
  receiptBasis: RunBasis | undefined
  /** Input signatures captured when the currently active run started (`MM-02`). */
  activeRunBasis: RunBasis | undefined
  /** The run being followed: its events as they arrive, until a receipt replaces them. */
  run: LiveRun | undefined
  /** Live progress reported by run_result while a long-running node executes. */
  runProgress: RunProgress | null
  liveness: Record<string, ProcessLiveness>
  /** How each node ended in this run, from its events. */
  outcomes: Record<string, 'cached' | 'done'>
  verdicts: Record<string, EdgeVerdict>
  /** While a connection is being dragged: Theorem's answer for each `node/port` it could land on. */
  dragVerdicts: Record<string, EdgeVerdict['status']>
  /** Per-node overrides for the next run; the receipt records what was applied. */
  tweaks: Record<string, JsonValue>
  /** Graph lint's latest diagnostics, by the node they name. */
  diagnostics: Record<string, Array<LintDiagnostic>>
  /** Counts edits, so a save can tell whether the document moved under it. */
  revision: number
  /** Counts opens and closes, so work that waited can tell its document is gone. */
  generation: number
  /** Bounded undo / redo history snapshots for the open canvas. */
  past: Array<HistorySnapshot>
  future: Array<HistorySnapshot>
  /** Internal coalescing metadata for rapid typing edits (`MM-01`). */
  historyGroupKey: string | undefined
  historyGroupAt: number
  /** Pre-drag snapshot for coalescing node drags into one undoable step (`MM-01`). */
  dragBaseline: HistorySnapshot | undefined
  undo: () => void
  redo: () => void
  beginMoveTransaction: () => void
  commitMoveTransaction: () => void
  open: (loaded: LoadedProgram, positions: Positions) => void
  close: () => void
  saved: (nodeId: string, contentId: string, definition: number) => void
  select: (nodeId: string | undefined) => void
  setSelection: (ids: Array<string>) => void
  measure: (id: string, size: { width: number; height: number }) => void
  setVerdict: (verdict: ProgramVerdict | undefined) => void
  addNote: (note: Pick<CanvasNote, 'x' | 'y'> & Partial<CanvasNote>) => void
  patchNote: (id: string, patch: Partial<CanvasNote>) => void
  removeNote: (id: string) => void
  group: (ids: Array<string>) => void
  ungroup: (id: string) => void
  patchGroup: (id: string, patch: Partial<CanvasGroup>) => void
  setRoute: (edgeId: string, route: Array<Waypoint>) => void
  applyLayout: (positions: Positions, groups: Array<CanvasGroup>) => void
  showProposal: (
    proposal: PendingProposal | undefined,
    places: Positions,
  ) => void
  adoptProposal: (proposal: PendingProposal, places: Positions) => void
  place: (nodeId: string, x: number, y: number) => void
  placeMany: (updates: Positions) => void
  duplicateNodes: (nodeIds: Array<string>) => Array<string>
  patchNode: (nodeId: string, patch: Partial<ProgramNode>) => void
  removeNode: (nodeId: string) => void
  removeNodes: (nodeIds: Array<string>) => void
  setIdentity: (identity: { name?: string; intent?: string }) => void
  setSpaceMembership: (membership: {
    projectId: string | undefined
    spaceId: string | undefined
  }) => void
  setParameter: (nodeId: string, name: string, value: unknown) => void
  chooseAffordance: (nodeId: string, affordanceId: string) => void
  promoteParameter: (nodeId: string, name: string, shapeId: string) => void
  demoteParameter: (nodeId: string, name: string) => void
  setCollapsed: (nodeId: string, collapsed: boolean) => void
  setDragVerdict: (key: string, status: EdgeVerdict['status']) => void
  clearDragVerdicts: () => void
  reconnectEdge: (
    edgeId: string,
    edge: ProgramEdge,
    verdict: EdgeVerdict,
  ) => void
  addEdge: (edge: ProgramEdge, verdict: EdgeVerdict) => void
  removeEdges: (edgeIds: Array<string>) => void
  setVerdicts: (verdicts: Record<string, EdgeVerdict>) => void
  setTweak: (nodeId: string, tweak: JsonValue | undefined) => void
  setPins: (pins: ProgramLayout['pins']) => void
  setTrigger: (trigger: ProgramDefinition['trigger']) => void
  setApproval: (approval: ProgramDefinition['approval']) => void
  setAuthority: (authority: ProgramDefinition['authority']) => void
  /** Replaces the definition with an edited copy of it. */
  adopt: (program: ProgramDefinition) => void
  setDiagnostics: (diagnostics: Record<string, Array<LintDiagnostic>>) => void
  attach: (nodeId: string, attachment: NodeAttachment) => void
  detach: (nodeId: string, attachmentId: string) => void
  setLisp: (revisions: ProgramLayout['lisp']) => void
  report: (receipt: ProgramRunReceipt, basis?: RunBasis) => void
  beginRun: (runId?: string, basis?: RunBasis) => void
  runStarted: (runId: string) => void
  runEvent: (event: LiveRunEvent) => void
  runSettled: (failure?: string, failureNode?: string) => void
  runDetached: () => void
  /** Contact was lost: the run keeps its pointer and can be followed again. */
  runLost: (failure: string) => void
  setRunProgress: (progress: RunProgress | null) => void
  setRunFailure: (failure: string | undefined) => void
  forgetRun: () => void
  setLiveness: (nodeId: string, liveness: ProcessLiveness) => void
}

export const AFFORDANCE_BLOCK = 'theorem.affordance'

/**
 * Every affordance a node runs is declared in the program's environment: a graph made from
 * another, as every starter's is, runs only what is declared, and nested programs look there
 * too. A binding named after an affordance no node runs any more goes with it.
 */
function withChosenBindings(program: ProgramDefinition): ProgramDefinition {
  const chosen = new Set(
    program.nodes.flatMap((node) =>
      node.kind === 'stochastic' && node.affordance_id !== AFFORDANCE_BLOCK
        ? [node.affordance_id]
        : [],
    ),
  )
  // An older saved graph can come without one.
  const environment = (
    program as { environment?: ProgramDefinition['environment'] }
  ).environment
  const kept = (environment?.bindings ?? []).filter(
    (binding) =>
      binding.engine_id !== binding.affordance_id ||
      chosen.has(binding.engine_id),
  )
  const bound = new Set(kept.map((binding) => binding.engine_id))
  const added = [...chosen]
    .filter((id) => !bound.has(id))
    .map((id) => ({ engine_id: id, affordance_id: id, params: {} }))
  return {
    ...program,
    environment: { ...environment, bindings: [...kept, ...added] },
  }
}

function snapshotOf(doc: ProgramDoc): HistorySnapshot | undefined {
  if (!doc.program) return undefined
  return {
    program: doc.program,
    layout: doc.layout,
    positions: doc.positions,
  }
}

/**
 * Push an undo boundary and ALWAYS invalidate the redo branch (`MM-01`).
 * Coalesces rapid consecutive typing edits on the same target key within 800ms
 * while still clearing `future` immediately on any mutation after Undo.
 */
function recordHistory(
  doc: ProgramDoc,
  coalesceKey?: string,
): Pick<
  ProgramDoc,
  'past' | 'future' | 'historyGroupKey' | 'historyGroupAt' | 'dragBaseline'
> {
  const now = Date.now()
  const snap = snapshotOf(doc)
  if (
    coalesceKey &&
    doc.historyGroupKey === coalesceKey &&
    now - doc.historyGroupAt < HISTORY_COALESCE_MS &&
    doc.past.length > 0
  ) {
    return {
      past: doc.past,
      future: [],
      historyGroupKey: coalesceKey,
      historyGroupAt: now,
      dragBaseline: undefined,
    }
  }
  const past = snap
    ? [...doc.past.slice(-(MAX_HISTORY - 1)), snap]
    : doc.past
  return {
    past,
    future: [],
    historyGroupKey: coalesceKey,
    historyGroupAt: coalesceKey ? now : 0,
    dragBaseline: undefined,
  }
}

const edited = (
  doc: ProgramDoc,
  program: ProgramDefinition,
  coalesceKey?: string,
): Pick<
  ProgramDoc,
  | 'program'
  | 'revision'
  | 'definitionRevision'
  | 'run'
  | 'past'
  | 'future'
  | 'historyGroupKey'
  | 'historyGroupAt'
  | 'dragBaseline'
> => ({
  program,
  revision: doc.revision + 1,
  definitionRevision: doc.definitionRevision + 1,
  // Clear stale run failure banner as soon as the user edits the graph.
  run: doc.run?.failure
    ? { ...doc.run, failure: undefined, failureNode: undefined }
    : doc.run,
  ...recordHistory(doc, coalesceKey),
})

/** Layout-only mutation: undoable and clears redo branch, without bumping `definitionRevision`. */
const laidOut = (
  doc: ProgramDoc,
  layout: ProgramLayout,
  coalesceKey?: string,
) => ({
  layout,
  revision: doc.revision + 1,
  ...recordHistory(doc, coalesceKey),
})

/** Per-frame drag update without creating per-pixel undo history entries (`MM-01`). */
const laidOutRaw = (doc: ProgramDoc, layout: ProgramLayout) => ({
  layout,
  revision: doc.revision + 1,
})

function layoutOrPositionsMoved(before: HistorySnapshot, doc: ProgramDoc): boolean {
  const keys = new Set([
    ...Object.keys(before.positions),
    ...Object.keys(doc.positions),
  ])
  for (const key of keys) {
    const a = before.positions[key]
    const b = doc.positions[key]
    if (!a || !b || a.x !== b.x || a.y !== b.y) return true
  }
  const prevNotes = before.layout.notes ?? []
  const nextNotes = doc.layout.notes ?? []
  if (prevNotes.length !== nextNotes.length) return true
  for (let i = 0; i < prevNotes.length; i++) {
    if (
      prevNotes[i]!.x !== nextNotes[i]!.x ||
      prevNotes[i]!.y !== nextNotes[i]!.y
    ) {
      return true
    }
  }
  const prevGroups = before.layout.groups ?? []
  const nextGroups = doc.layout.groups ?? []
  if (prevGroups.length !== nextGroups.length) return true
  for (let i = 0; i < prevGroups.length; i++) {
    if (
      prevGroups[i]!.x !== nextGroups[i]!.x ||
      prevGroups[i]!.y !== nextGroups[i]!.y
    ) {
      return true
    }
  }
  return false
}

/** Where a node is on the canvas, whichever group it is positioned inside. */
function absolute(doc: ProgramDoc, id: string) {
  const at = doc.positions[id] ?? { x: 0, y: 0 }
  const parent = doc.layout.groups?.find((group) => group.members.includes(id))
  return parent ? { x: at.x + parent.x, y: at.y + parent.y } : at
}

export type LiveRunEvent = {
  sequence: number
  node_id: string
  kind: string
  cached?: boolean
  liveness?: ProcessLiveness | null
  refusal_code?: string | null
  message?: string | null
}

export type LiveRun = {
  runId?: string
  events: Array<LiveRunEvent>
  active: boolean
  failure?: string
  /** The node Theorem named when it refused the run. */
  failureNode?: string
  /** This page stopped watching; the run itself may still be going. */
  detached?: boolean
}

export const useProgramDoc = create<ProgramDoc>((set, get) => ({
  nodeId: undefined,
  contentId: undefined,
  program: undefined,
  layout: {},
  positions: {},
  selected: undefined,
  selection: [],
  sizes: {},
  verdict: undefined,
  definitionRevision: 0,
  savedDefinition: 0,
  proposal: undefined,
  proposalPlaces: {},
  receipt: undefined,
  receiptBasis: undefined,
  activeRunBasis: undefined,
  run: undefined,
  runProgress: null,
  liveness: {},
  outcomes: {},
  verdicts: {},
  dragVerdicts: {},
  tweaks: {},
  diagnostics: {},
  revision: 0,
  generation: 0,
  past: [],
  future: [],
  historyGroupKey: undefined,
  historyGroupAt: 0,
  dragBaseline: undefined,
  undo: () =>
    set((doc) => {
      if (!doc.program || doc.past.length === 0) return doc
      const previous = doc.past[doc.past.length - 1]
      if (!previous) return doc
      const programChanged = previous.program !== doc.program
      return {
        program: previous.program,
        layout: previous.layout,
        positions: previous.positions,
        past: doc.past.slice(0, -1),
        future: [
          { program: doc.program, layout: doc.layout, positions: doc.positions },
          ...doc.future.slice(0, MAX_HISTORY - 1),
        ],
        historyGroupKey: undefined,
        historyGroupAt: 0,
        dragBaseline: undefined,
        revision: doc.revision + 1,
        definitionRevision: programChanged
          ? doc.definitionRevision + 1
          : doc.definitionRevision,
        run: doc.run?.failure
          ? { ...doc.run, failure: undefined, failureNode: undefined }
          : doc.run,
      }
    }),
  redo: () =>
    set((doc) => {
      if (!doc.program || doc.future.length === 0) return doc
      const [next, ...rest] = doc.future
      if (!next) return doc
      const programChanged = next.program !== doc.program
      return {
        program: next.program,
        layout: next.layout,
        positions: next.positions,
        past: [
          ...doc.past.slice(-(MAX_HISTORY - 1)),
          { program: doc.program, layout: doc.layout, positions: doc.positions },
        ],
        future: rest,
        historyGroupKey: undefined,
        historyGroupAt: 0,
        dragBaseline: undefined,
        revision: doc.revision + 1,
        definitionRevision: programChanged
          ? doc.definitionRevision + 1
          : doc.definitionRevision,
      }
    }),
  beginMoveTransaction: () =>
    set((doc) => {
      const snap = snapshotOf(doc)
      return snap ? { dragBaseline: snap } : doc
    }),
  commitMoveTransaction: () =>
    set((doc) => {
      const baseline = doc.dragBaseline
      if (!baseline) return doc
      if (!layoutOrPositionsMoved(baseline, doc)) {
        return { dragBaseline: undefined }
      }
      return {
        past: [...doc.past.slice(-(MAX_HISTORY - 1)), baseline],
        future: [],
        historyGroupKey: undefined,
        historyGroupAt: 0,
        dragBaseline: undefined,
      }
    }),
  open: (loaded, positions) => {
    // The same program coming back from the server keeps what was selected on it.
    const { nodeId, selected } = get()
    const kept =
      nodeId === loaded.node_id &&
      loaded.program.nodes.some((node) => node.id === selected)
        ? selected
        : undefined
    set({
      nodeId: loaded.node_id,
      contentId: loaded.content_id,
      program: loaded.program,
      layout: loaded.layout ?? {},
      positions,
      selected: kept,
      selection: kept ? [kept] : [],
      sizes: {},
      verdict: undefined,
      definitionRevision: 0,
      savedDefinition: 0,
      proposal: undefined,
      proposalPlaces: {},
      receipt: undefined,
      receiptBasis: undefined,
      activeRunBasis: undefined,
      run: undefined,
      runProgress: null,
      liveness: {},
      outcomes: {},
      verdicts: {},
      tweaks: {},
      diagnostics: {},
      revision: 0,
      generation: get().generation + 1,
      past: [],
      future: [],
      historyGroupKey: undefined,
      historyGroupAt: 0,
      dragBaseline: undefined,
    })
  },
  close: () =>
    set((doc) => ({
      generation: doc.generation + 1,
      nodeId: undefined,
      contentId: undefined,
      program: undefined,
      selected: undefined,
      selection: [],
      proposal: undefined,
      receipt: undefined,
      receiptBasis: undefined,
      activeRunBasis: undefined,
      run: undefined,
      runProgress: null,
      past: [],
      future: [],
      historyGroupKey: undefined,
      historyGroupAt: 0,
      dragBaseline: undefined,
    })),
  saved: (nodeId, contentId, definition) =>
    set({ nodeId, contentId, savedDefinition: definition }),
  select: (selected) =>
    set({ selected, selection: selected ? [selected] : [] }),
  setSelection: (selection) =>
    set((doc) => {
      const programNodes = selection.filter((id) =>
        doc.program?.nodes.some((node) => node.id === id),
      )
      return {
        selection,
        selected: programNodes.length === 1 ? programNodes[0] : undefined,
      }
    }),
  measure: (id, size) =>
    set((doc) => ({ sizes: { ...doc.sizes, [id]: size } })),
  setVerdict: (verdict) => set({ verdict }),
  setIdentity: (identity) =>
    set((doc) =>
      doc.program ? edited(doc, { ...doc.program, ...identity }, 'identity') : {},
    ),
  place: (nodeId, x, y) =>
    set((doc) => {
      if (doc.layout.notes?.some((note) => note.id === nodeId)) {
        return laidOutRaw(doc, {
          ...doc.layout,
          notes: doc.layout.notes.map((note) =>
            note.id === nodeId ? { ...note, x, y } : note,
          ),
        })
      }
      if (doc.layout.groups?.some((group) => group.id === nodeId)) {
        return laidOutRaw(doc, {
          ...doc.layout,
          groups: doc.layout.groups.map((group) =>
            group.id === nodeId ? { ...group, x, y } : group,
          ),
        })
      }
      return {
        positions: { ...doc.positions, [nodeId]: { x, y } },
        revision: doc.revision + 1,
      }
    }),
  addNote: (note) =>
    set((doc) => {
      const id = `note-${crypto.randomUUID().slice(0, 8)}`
      return laidOut(doc, {
        ...doc.layout,
        notes: [
          ...(doc.layout.notes ?? []),
          { id, text: '', width: 240, height: 140, ...note },
        ],
      })
    }),
  patchNote: (id, patch) =>
    set((doc) =>
      laidOut(
        doc,
        {
          ...doc.layout,
          notes: doc.layout.notes?.map((note) =>
            note.id === id ? { ...note, ...patch } : note,
          ),
        },
        `note:${id}`,
      ),
    ),
  removeNote: (id) =>
    set((doc) =>
      laidOut(doc, {
        ...doc.layout,
        notes: doc.layout.notes?.filter((note) => note.id !== id),
      }),
    ),
  group: (ids) =>
    set((doc) => {
      const members = ids.filter((id) =>
        doc.program?.nodes.some((node) => node.id === id),
      )
      if (members.length === 0) return doc
      const boxes = members.map((id) => {
        const at = absolute(doc, id)
        const size = doc.sizes[id] ?? { width: 248, height: 120 }
        return { id, ...at, ...size }
      })
      const x = Math.min(...boxes.map((b) => b.x)) - GROUP_PADDING.side
      const y = Math.min(...boxes.map((b) => b.y)) - GROUP_PADDING.top
      const right = Math.max(...boxes.map((b) => b.x + b.width))
      const bottom = Math.max(...boxes.map((b) => b.y + b.height))
      const positions = { ...doc.positions }
      for (const box of boxes) {
        positions[box.id] = { x: box.x - x, y: box.y - y }
      }
      return {
        positions,
        ...laidOut(doc, {
          ...doc.layout,
          groups: [
            // A node belongs to one group; grouping it again moves it.
            ...(doc.layout.groups ?? []).map((group) => ({
              ...group,
              members: group.members.filter((id) => !members.includes(id)),
            })),
            {
              id: `group-${crypto.randomUUID().slice(0, 8)}`,
              label: 'Group',
              x,
              y,
              width: right - x + GROUP_PADDING.side,
              height: bottom - y + GROUP_PADDING.side,
              members,
            },
          ],
        }),
      }
    }),
  ungroup: (id) =>
    set((doc) => {
      const group = doc.layout.groups?.find((candidate) => candidate.id === id)
      if (!group) return doc
      const positions = { ...doc.positions }
      for (const member of group.members) {
        positions[member] = absolute(doc, member)
      }
      return {
        positions,
        ...laidOut(doc, {
          ...doc.layout,
          groups: doc.layout.groups?.filter((candidate) => candidate.id !== id),
        }),
      }
    }),
  patchGroup: (id, patch) =>
    set((doc) =>
      laidOut(
        doc,
        {
          ...doc.layout,
          groups: doc.layout.groups?.map((group) =>
            group.id === id ? { ...group, ...patch } : group,
          ),
        },
        `group:${id}`,
      ),
    ),
  setRoute: (edgeId, route) =>
    set((doc) => {
      const reroutes = { ...doc.layout.reroutes }
      if (route.length) reroutes[edgeId] = route
      else delete reroutes[edgeId]
      return laidOut(doc, { ...doc.layout, reroutes })
    }),
  applyLayout: (positions, groups) =>
    set((doc) => ({
      positions,
      ...laidOut(doc, { ...doc.layout, groups, reroutes: {} }),
    })),
  showProposal: (proposal, proposalPlaces) => set({ proposal, proposalPlaces }),
  adoptProposal: (accepted, places) =>
    set((doc) => ({
      ...edited(doc, accepted.proposal.proposed_program),
      positions: { ...doc.positions, ...places },
      proposal: undefined,
      proposalPlaces: {},
    })),
  placeMany: (updates) =>
    set((doc) => {
      if (Object.keys(updates).length === 0) return doc
      return {
        positions: { ...doc.positions, ...updates },
        revision: doc.revision + 1,
        ...recordHistory(doc),
      }
    }),
  duplicateNodes: (nodeIds) => {
    const doc = useProgramDoc.getState()
    if (!doc.program || nodeIds.length === 0) return []
    const wanted = new Set(nodeIds)
    const originals = doc.program.nodes.filter((n) => wanted.has(n.id))
    if (originals.length === 0) return []

    const idMap = new Map<string, string>()
    let workingProgram = doc.program
    const clonedNodes: Array<ProgramNode> = []
    const nextPositions: Positions = { ...doc.positions }

    for (const orig of originals) {
      const nextId = nodeIdFor(workingProgram, orig.id)
      idMap.set(orig.id, nextId)
      const cloned: ProgramNode = structuredClone({ ...orig, id: nextId })
      clonedNodes.push(cloned)
      workingProgram = {
        ...workingProgram,
        nodes: [...workingProgram.nodes, cloned],
      }
      const prev = doc.positions[orig.id] ?? { x: 0, y: 0 }
      nextPositions[nextId] = { x: prev.x + 40, y: prev.y + 40 }
    }

    const clonedEdges: Array<ProgramEdge> = doc.program.edges
      .filter((e) => idMap.has(e.from_node) && idMap.has(e.to_node))
      .map((e) => ({
        ...e,
        id: `${idMap.get(e.from_node)}-${idMap.get(e.to_node)}-${crypto.randomUUID().slice(0, 8)}`,
        from_node: idMap.get(e.from_node)!,
        to_node: idMap.get(e.to_node)!,
      }))

    const newIds = clonedNodes.map((n) => n.id)
    set((current) => {
      if (!current.program) return current
      return {
        ...edited(current, {
          ...current.program,
          nodes: [...current.program.nodes, ...clonedNodes],
          edges: [...current.program.edges, ...clonedEdges],
        }),
        positions: nextPositions,
        selection: newIds,
        selected: newIds[0],
      }
    })
    return newIds
  },
  patchNode: (nodeId, patch) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(doc, {
        ...doc.program,
        nodes: doc.program.nodes.map((node) =>
          node.id === nodeId ? ({ ...node, ...patch } as ProgramNode) : node,
        ),
      })
    }),
  removeNode: (nodeId) => get().removeNodes([nodeId]),
  removeNodes: (nodeIds) =>
    set((doc) => {
      if (!doc.program || nodeIds.length === 0) return doc
      const gone = new Set(nodeIds)
      return {
        ...edited(
          doc,
          withChosenBindings({
            ...doc.program,
            nodes: doc.program.nodes.filter((node) => !gone.has(node.id)),
            edges: doc.program.edges.filter(
              (edge) => !gone.has(edge.from_node) && !gone.has(edge.to_node),
            ),
          }),
        ),
        layout: {
          ...doc.layout,
          groups: doc.layout.groups?.map((group) => ({
            ...group,
            members: group.members.filter((id) => !gone.has(id)),
          })),
        },
        selected: doc.selected && gone.has(doc.selected) ? undefined : doc.selected,
        selection: doc.selection.filter((id) => !gone.has(id)),
      }
    }),
  setSpaceMembership: ({ projectId, spaceId }) =>
    set((doc) => {
      if (!doc.program) return doc
      const metadata = { ...doc.program.metadata }
      if (projectId) metadata.project_id = projectId
      else delete metadata.project_id
      if (spaceId) metadata.space_id = spaceId
      else delete metadata.space_id
      return edited(doc, { ...doc.program, metadata })
    }),
  chooseAffordance: (nodeId, affordanceId) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(
        doc,
        withChosenBindings({
          ...doc.program,
          nodes: doc.program.nodes.map((node) =>
            node.id === nodeId && node.kind === 'stochastic'
              ? { ...node, affordance_id: affordanceId }
              : node,
          ),
        }),
      )
    }),
  setParameter: (nodeId, name, value) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(
        doc,
        {
          ...doc.program,
          nodes: doc.program.nodes.map((node) => {
            if (node.id !== nodeId) return node
            const parameters = { ...node.parameters }
            if (value === undefined) delete parameters[name]
            else parameters[name] = value as JsonValue
            return { ...node, parameters }
          }),
        },
        `param:${nodeId}:${name}`,
      )
    }),
  promoteParameter: (nodeId, name, shapeId) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(doc, {
        ...doc.program,
        nodes: doc.program.nodes.map((node) => {
          if (node.id !== nodeId) return node
          if (node.inputs.some((port) => port.id === name)) return node
          return {
            ...node,
            inputs: [...node.inputs, { id: name, shape_id: shapeId }],
          }
        }),
      })
    }),
  demoteParameter: (nodeId, name) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(doc, {
        ...doc.program,
        nodes: doc.program.nodes.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                inputs: node.inputs.filter((port) => port.id !== name),
              }
            : node,
        ),
        edges: doc.program.edges.filter(
          (edge) => !(edge.to_node === nodeId && edge.to_port === name),
        ),
      })
    }),
  setCollapsed: (nodeId, collapsed) =>
    set((doc) => {
      const rest = (doc.layout.collapsed ?? []).filter((id) => id !== nodeId)
      return laidOut(doc, {
        ...doc.layout,
        collapsed: collapsed ? [...rest, nodeId] : rest,
      })
    }),
  setDragVerdict: (key, status) =>
    set((doc) => ({ dragVerdicts: { ...doc.dragVerdicts, [key]: status } })),
  clearDragVerdicts: () => set({ dragVerdicts: {} }),
  reconnectEdge: (edgeId, edge, verdict) =>
    set((doc) => {
      if (!doc.program) return doc
      const { [edgeId]: _replaced, ...verdicts } = doc.verdicts
      return {
        // The moved wire takes the input it lands on, as a new one would.
        ...edited(doc, {
          ...doc.program,
          edges: [
            ...doc.program.edges.filter(
              (candidate) =>
                candidate.id !== edgeId &&
                (candidate.to_node !== edge.to_node ||
                  candidate.to_port !== edge.to_port),
            ),
            edge,
          ],
        }),
        verdicts: { ...verdicts, [edge.id]: verdict },
      }
    }),
  addEdge: (edge, verdict) =>
    set((doc) => {
      if (!doc.program) return doc
      return {
        // An input takes one wire, so the new one takes the place of what was there.
        ...edited(doc, {
          ...doc.program,
          edges: [
            ...doc.program.edges.filter(
              (other) =>
                other.to_node !== edge.to_node ||
                other.to_port !== edge.to_port,
            ),
            edge,
          ],
        }),
        verdicts: { ...doc.verdicts, [edge.id]: verdict },
      }
    }),
  removeEdges: (edgeIds) =>
    set((doc) => {
      if (!doc.program) return doc
      return edited(doc, {
        ...doc.program,
        edges: doc.program.edges.filter((edge) => !edgeIds.includes(edge.id)),
      })
    }),
  setVerdicts: (verdicts) => set({ verdicts }),
  setTweak: (nodeId, tweak) =>
    set((doc) => {
      const tweaks = { ...doc.tweaks }
      if (tweak === undefined) delete tweaks[nodeId]
      else tweaks[nodeId] = tweak
      return { tweaks }
    }),
  setPins: (pins) =>
    set((doc) => ({
      layout: { ...doc.layout, pins },
      revision: doc.revision + 1,
    })),
  setTrigger: (trigger) =>
    set((doc) =>
      doc.program ? edited(doc, { ...doc.program, trigger }) : doc,
    ),
  setApproval: (approval) =>
    set((doc) =>
      doc.program ? edited(doc, { ...doc.program, approval }) : doc,
    ),
  setAuthority: (authority) =>
    set((doc) =>
      doc.program ? edited(doc, { ...doc.program, authority }) : doc,
    ),
  adopt: (program) => set((doc) => (doc.program ? edited(doc, program) : doc)),
  setDiagnostics: (diagnostics) => set({ diagnostics }),
  attach: (nodeId, attachment) =>
    set((doc) => ({
      layout: {
        ...doc.layout,
        attachments: {
          ...doc.layout.attachments,
          [nodeId]: [...(doc.layout.attachments?.[nodeId] ?? []), attachment],
        },
      },
      revision: doc.revision + 1,
    })),
  detach: (nodeId, attachmentId) =>
    set((doc) => ({
      layout: {
        ...doc.layout,
        attachments: {
          ...doc.layout.attachments,
          [nodeId]: (doc.layout.attachments?.[nodeId] ?? []).filter(
            (attachment) => attachment.id !== attachmentId,
          ),
        },
      },
      revision: doc.revision + 1,
    })),
  setLisp: (lisp) =>
    set((doc) => ({
      layout: { ...doc.layout, lisp },
      revision: doc.revision + 1,
    })),
  report: (receipt, basis) =>
    set((doc) => {
      const resolvedBasis: RunBasis | undefined =
        basis ??
        doc.activeRunBasis ??
        (doc.program
          ? {
              runId: receipt.run_id,
              definitionRevision: doc.definitionRevision,
              nodeSignatures: computeNodeInputSignatures(
                doc.program,
                doc.tweaks,
                doc.layout.pins,
              ),
            }
          : undefined)
      return {
        receipt,
        receiptBasis: resolvedBasis
          ? { ...resolvedBasis, runId: receipt.run_id }
          : undefined,
        activeRunBasis: undefined,
        runProgress: null,
        liveness: receipt.final_liveness,
      }
    }),
  setLiveness: (nodeId, liveness) =>
    set((doc) => ({ liveness: { ...doc.liveness, [nodeId]: liveness } })),
  beginRun: (runId, basis) =>
    set((doc) => ({
      run: { runId, events: [], active: true },
      runProgress: null,
      // Keep the last successful receipt visible while a rerun executes or if it fails (`MM-02`).
      activeRunBasis:
        basis ??
        (doc.program
          ? {
              runId,
              definitionRevision: doc.definitionRevision,
              nodeSignatures: computeNodeInputSignatures(
                doc.program,
                doc.tweaks,
                doc.layout.pins,
              ),
            }
          : undefined),
      liveness: {},
      outcomes: {},
    })),
  runStarted: (runId) =>
    set((doc) => ({ run: doc.run && { ...doc.run, runId } })),
  runEvent: (event) =>
    set((doc) => {
      if (!doc.run) return {}
      const last = doc.run.events.at(-1)
      if (last && event.sequence <= last.sequence) return {}
      return {
        run: { ...doc.run, events: [...doc.run.events, event] },
        liveness: event.liveness
          ? { ...doc.liveness, [event.node_id]: event.liveness }
          : doc.liveness,
        outcomes:
          event.kind === 'execution_cached' || event.cached
            ? { ...doc.outcomes, [event.node_id]: 'cached' }
            : event.kind === 'node_finished' &&
                doc.outcomes[event.node_id] !== 'cached'
              ? { ...doc.outcomes, [event.node_id]: 'done' }
              : doc.outcomes,
      }
    }),
  runSettled: (failure, failureNode) =>
    set((doc) => ({
      run: doc.run && { ...doc.run, active: false, failure, failureNode },
      runProgress: null,
    })),
  runDetached: () =>
    set((doc) => ({
      run: doc.run && { ...doc.run, active: false, detached: true },
      runProgress: null,
    })),
  runLost: (failure) =>
    set((doc) => ({
      run: doc.run && {
        ...doc.run,
        active: false,
        detached: true,
        failure,
      },
      runProgress: null,
    })),
  setRunProgress: (runProgress) => set({ runProgress }),
  setRunFailure: (failure) =>
    set((doc) => ({
      run: {
        events: [],
        ...doc.run,
        active: false,
        failure,
        failureNode: undefined,
      },
      runProgress: null,
    })),
  forgetRun: () =>
    set((doc) => {
      const { last_run_id: _dropped, ...layout } = doc.layout
      return { run: undefined, runProgress: null, layout }
    }),
}))

/** Canonical entry for dropping, pasting, or uploading an image directly onto a canvas as a connectable node. */
export const IMAGE_INPUT_ENTRY: CatalogEntry = {
  id: 'theorem.media.image_input',
  group: 'media',
  class_name: 'Image',
  source: { library: 'theorem', version: '1.0' },
  input_shape: { kind: 'other' },
  output_shape: { kind: 'other' },
  lifecycle: 'stable',
  node_kind: 'source',
  contract: {
    id: 'contract:theorem.media.image_input',
    name: 'Image',
    version: '1.0.0',
    description:
      'Upload or pick a durable image asset and pass it to downstream image, edit, or artifact operators.',
    capabilities: [
      {
        name: 'image_input',
        description: 'Provide a durable uploaded image asset to downstream nodes.',
        has_side_effects: false,
        input_schema: {
          type: 'object',
          properties: {
            assetId: {
              type: 'string',
              title: 'Image',
              default: '',
              'x-control': 'image_upload',
            },
          },
        },
      },
    ],
  },
  input_ports: [],
  output_ports: [
    { id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null },
  ],
}

/** The kind fields a new node starts with, filled from what its catalog entry names. */
function kindFields(entry: CatalogEntry): Record<string, unknown> {
  const kind = entry.node_kind ?? 'stochastic'
  switch (kind) {
    case 'source':
      return {
        kind,
        // A page fetch reads the web; media input sources read media assets; other sources read a tenant table.
        selector:
          entry.group === 'monitor'
            ? { plane: 'rusty_web', label: '', predicates: { op: entry.id } }
            : entry.id === 'theorem.media.image_input' ||
                entry.id === 'theorem.media.photo_references'
              ? { plane: 'tenant_graph', label: 'TheoremMediaAsset', predicates: {} }
              : { plane: 'tenant_graph', label: '', predicates: {} },
      }
    case 'sentinel':
      return {
        kind,
        question: '',
        watch: {},
        target_derivation_id: '',
      }
    case 'rule':
      // A catalog rule is named by its block, as Theorem's own starters name it.
      // An empty root is refused by every validation.
      return { kind, expression_root: `expr:sha256:${entry.id}` }
    case 'verify':
      return { kind, verifier_id: entry.id }
    case 'fold':
      return { kind, target_derivation_id: '' }
    case 'human_input':
      return {
        kind,
        prompt: 'Should this continue?',
        coordination_stream: 'program.asks',
      }
    case 'sink':
      return {
        kind,
        sink_id: entry.id,
        asserts: false,
        effect: sinkEffect(entry),
      }
    case 'compound':
      return {
        kind,
        interior_program_id: entry.published_program_id ?? '',
        pinned_content_id: entry.published_program_id ?? '',
      }
    case 'view':
      return { kind, surface_id: 'rerun' }
    default:
      return { kind: 'stochastic', affordance_id: entry.id }
  }
}

export function nodeFromEntry(
  program: ProgramDefinition,
  entry: CatalogEntry,
): ProgramNode {
  const id = nodeIdFor(program, entry.class_name ?? entry.id)
  // A new block carries the defaults its controls show, so what a person reads is
  // what runs; an operation may read a missing value from elsewhere.
  const declared = entry.contract
    ? declaredParameters({ contract: entry.contract })
    : []
  // An empty default is not written: Theorem reads a node's own value ahead of a wired
  // one, so an empty prompt here would silence the wire.
  const defaults = declared.flatMap((parameter) =>
    parameter.defaultValue === undefined ||
    parameter.defaultValue === null ||
    parameter.defaultValue === ''
      ? []
      : [[parameter.name, parameter.defaultValue]],
  )
  return {
    ...(defaults.length > 0 && { parameters: Object.fromEntries(defaults) }),
    id,
    block_id: entry.id,
    contract: entry.contract,
    inputs: entry.input_ports,
    outputs: entry.output_ports,
    bypassed: false,
    muted: false,
    ...kindFields(entry),
    // A monitor sentinel records its conclusion under a target of its own.
    ...(entry.node_kind === 'sentinel' && entry.group === 'monitor'
      ? { target_derivation_id: `monitor:signal:${program.name}:${id}` }
      : {}),
  } as unknown as ProgramNode
}

type PortEnd = { node: string; port: ProgramPort }
export type Placement = {
  from?: PortEnd
  to?: PortEnd
  replacing?: string
}

/**
 * The first of a block's ports Theorem lets this wire use, with its verdict. A block
 * can take several kinds of input, and the one that fits need not be listed first;
 * when none fits, the refusal is about the first.
 */
async function firstThatFits(
  ports: Array<ProgramPort>,
  judge: (port: ProgramPort) => Promise<EdgeVerdict>,
): Promise<{ port: ProgramPort; verdict: EdgeVerdict } | undefined> {
  let fallback: { port: ProgramPort; verdict: EdgeVerdict } | undefined
  for (const port of ports) {
    const verdict = await judge(port)
    if (verdict.status === 'compatible') return { port, verdict }
    if (verdict.status === 'undetermined' && fallback?.verdict.status !== 'undetermined')
      fallback = { port, verdict }
    fallback ??= { port, verdict }
  }
  return fallback
}

/**
 * The connections a placement would make, judged by Theorem. All of them land or none
 * do: a refused splice leaves the wire it would have replaced in place.
 */
async function judgeEdges(
  node: ProgramNode,
  connect: Placement,
): Promise<
  | { refused: { message: EdgeVerdict; at: 'from' | 'to' } }
  | { edges: Array<ProgramEdge>; verdicts: Record<string, EdgeVerdict> }
> {
  const stamp = crypto.randomUUID().slice(0, 8)
  const edges: Array<ProgramEdge> = []
  const verdicts: Record<string, EdgeVerdict> = {}
  const { from, to } = connect
  const entry =
    from &&
    (await firstThatFits(node.inputs, (port) => validateEdge(from.port, port)))
  if (from && entry) {
    if (entry.verdict.status === 'mismatch')
      return { refused: { message: entry.verdict, at: 'from' } }
    const id = `${from.node}-${node.id}-${stamp}`
    verdicts[id] = entry.verdict
    edges.push({
      id,
      from_node: from.node,
      from_port: from.port.id,
      to_node: node.id,
      to_port: entry.port.id,
    })
  }
  const exit =
    to &&
    (await firstThatFits(node.outputs, (port) => validateEdge(port, to.port)))
  if (to && exit) {
    if (exit.verdict.status === 'mismatch')
      return { refused: { message: exit.verdict, at: 'to' } }
    const id = `${node.id}-${to.node}-${stamp}`
    verdicts[id] = exit.verdict
    edges.push({
      id,
      from_node: node.id,
      from_port: exit.port.id,
      to_node: to.node,
      to_port: to.port.id,
    })
  }
  return { edges, verdicts }
}

/**
 * Taken before work that waits, it answers afterwards whether the document that work
 * started on is still the one open.
 */
export function sameDocument(): () => boolean {
  const { generation } = useProgramDoc.getState()
  return () => useProgramDoc.getState().generation === generation
}

/** A new block goes in, spliced into a wire when the palette opened on one. */
export async function insertNode(
  entry: CatalogEntry,
  at: { x: number; y: number },
  connect: Placement = {},
): Promise<{ refused?: EdgeVerdict }> {
  const before = useProgramDoc.getState().program
  if (!before) return {}
  const still = sameDocument()
  const node = nodeFromEntry(before, entry)
  const judged = await judgeEdges(node, connect)
  if (!still()) return {}
  if ('refused' in judged) return { refused: judged.refused.message }
  const doc = useProgramDoc.getState()
  if (!doc.program) return {}
  // Another insertion may have taken this id while the wires were judged; the block
  // then takes the next free one, and its wires follow it.
  const placed = doc.program.nodes.some((other) => other.id === node.id)
    ? nodeFromEntry(doc.program, entry)
    : node
  const wires = judged.edges.map((edge) => ({
    ...edge,
    from_node: edge.from_node === node.id ? placed.id : edge.from_node,
    to_node: edge.to_node === node.id ? placed.id : edge.to_node,
  }))
  useProgramDoc.setState({
    ...edited(
      doc,
      withChosenBindings({
        ...doc.program,
        nodes: [...doc.program.nodes, placed],
        edges: [
          ...doc.program.edges.filter(
            (edge) =>
              edge.id !== connect.replacing &&
              !wires.some(
                (next) =>
                  next.to_node === edge.to_node &&
                  next.to_port === edge.to_port,
              ),
          ),
          ...wires,
        ],
      }),
    ),
    verdicts: { ...doc.verdicts, ...judged.verdicts },
    positions: { ...doc.positions, [placed.id]: at },
    selected: placed.id,
    selection: [placed.id],
  })
  return {}
}

/** Inserts a connectable `Image` source node with an uploaded durable `assetId` already bound. */
export function insertImageNode(
  assetId: string,
  at: { x: number; y: number },
): string | undefined {
  const doc = useProgramDoc.getState()
  if (!doc.program) return undefined
  const node = nodeFromEntry(doc.program, IMAGE_INPUT_ENTRY)
  const placed: ProgramNode = {
    ...node,
    parameters: { ...(node.parameters ?? {}), assetId },
  }
  useProgramDoc.setState({
    ...edited(doc, {
      ...doc.program,
      nodes: [...doc.program.nodes, placed],
    }),
    positions: { ...doc.positions, [placed.id]: at },
    selected: placed.id,
    selection: [placed.id],
  })
  return placed.id
}

/** A wire's two ends, for placing something on it. */
export function wireEnds(
  program: ProgramDefinition,
  edge: ProgramEdge,
): { from?: PortEnd; to?: PortEnd } {
  const fromPort = program.nodes
    .find((node) => node.id === edge.from_node)
    ?.outputs.find((port) => port.id === edge.from_port)
  const toPort = program.nodes
    .find((node) => node.id === edge.to_node)
    ?.inputs.find((port) => port.id === edge.to_port)
  return {
    from: fromPort && { node: edge.from_node, port: fromPort },
    to: toPort && { node: edge.to_node, port: toPort },
  }
}

/** The node and wire for a splice, while the node is free to take the wire. */
function spliceable(
  program: ProgramDefinition | undefined,
  nodeId: string,
  edgeId: string,
) {
  const node = program?.nodes.find((candidate) => candidate.id === nodeId)
  const wire = program?.edges.find((candidate) => candidate.id === edgeId)
  const input = node?.inputs[0]
  const output = node?.outputs[0]
  if (!program || !node || !wire || !input || !output) return undefined
  if (wire.from_node === nodeId || wire.to_node === nodeId) return undefined
  const taken = program.edges.some(
    (edge) =>
      (edge.to_node === nodeId && edge.to_port === input.id) ||
      (edge.from_node === nodeId && edge.from_port === output.id),
  )
  return taken ? undefined : { node, wire }
}

/** A node already on the canvas, dropped onto a wire. It must be free to take one. */
export async function spliceExisting(
  nodeId: string,
  edgeId: string,
): Promise<{ refused?: EdgeVerdict; spliced?: boolean }> {
  const before = useProgramDoc.getState().program
  const found = spliceable(before, nodeId, edgeId)
  if (!before || !found) return {}
  const still = sameDocument()
  const judged = await judgeEdges(found.node, wireEnds(before, found.wire))
  if (!still()) return {}
  if ('refused' in judged) return { refused: judged.refused.message }
  const doc = useProgramDoc.getState()
  // Another drop, or an edit, may have wired the node or moved the wire meanwhile.
  if (!doc.program || !spliceable(doc.program, nodeId, edgeId)) return {}
  useProgramDoc.setState({
    ...edited(doc, {
      ...doc.program,
      edges: [
        ...doc.program.edges.filter((edge) => edge.id !== edgeId),
        ...judged.edges,
      ],
    }),
    verdicts: { ...doc.verdicts, ...judged.verdicts },
  })
  return { spliced: true }
}
