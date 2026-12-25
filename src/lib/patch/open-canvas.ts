// SOURCING: zustand (already the app's state library). Which canvas Spaces has open and
// what is selected on it, for the parts of the app that sit outside the canvas: the chat
// box sends its message from here, and brings back what the assistant changed; the
// sidebar's context header shows the canvas and holds its actions.
import { create } from 'zustand'
import { itemsOf } from './kinds'
import type { PatchStore } from './store'
import { ASSET_URI_PREFIX } from './types'

/** What the drawn canvas can be asked to do from outside it. */
export type OpenCanvasTools = {
  /** Open the list of blocks to add, in the middle of the canvas. */
  openNodeList: () => void
  /** Focus and select a specific block on the canvas (e.g. one awaiting approval or running). */
  focusNode?: (nodeId: string) => void
  /** Open the fixed-screen-size inspector for a specific block. */
  openInspector?: (nodeId: string) => void
}

/** Concise selected block metadata included in Spaces chat contextReferences. */
export type SelectedBlockSummary = {
  nodeId: string
  label: string
  op: string
  mediaKinds?: Array<string>
  assetIds?: Array<string>
  role?: string
}

/** ProgramSurface (?mediaGraph=) registration so Spaces chat never falls back to General chat. */
export type OpenProgramCanvas = {
  graphId: string
  title: string
  selectedNodeIds: Array<string>
  selectedNodes?: Array<SelectedBlockSummary>
  onRefresh?: () => void | Promise<void>
}

type OpenCanvasState = {
  /** The open patch canvas's own store, while a patch canvas is open. */
  store?: PatchStore
  /** The open canvas's own controls, once it is drawn. */
  tools?: OpenCanvasTools
  /** Ids of the nodes selected on it. */
  selected: Array<string>
  /** Open ProgramSurface (?mediaGraph=) when viewing/editing a saved media graph. */
  program?: OpenProgramCanvas
}

export const useOpenCanvas = create<OpenCanvasState>(() => ({ selected: [] }))

/** Say a canvas is open. Returns what says it closed. */
export function announceCanvas(
  store: PatchStore,
  tools?: OpenCanvasTools,
): () => void {
  useOpenCanvas.setState({ store, tools, selected: [], program: undefined })
  return () => {
    // A newer canvas may already have taken its place.
    if (useOpenCanvas.getState().store === store)
      useOpenCanvas.setState({
        store: undefined,
        tools: undefined,
        selected: [],
      })
  }
}

/** Say a ProgramSurface (?mediaGraph=) is open. Returns what says it closed. */
export function announceProgramCanvas(program: OpenProgramCanvas): () => void {
  useOpenCanvas.setState({
    store: undefined,
    tools: undefined,
    selected: program.selectedNodeIds,
    program,
  })
  return () => {
    if (useOpenCanvas.getState().program?.graphId === program.graphId) {
      useOpenCanvas.setState({ program: undefined, selected: [] })
    }
  }
}

/** Say what is selected on `store`'s canvas. Ignored once another canvas is open. */
export function announceSelection(
  store: PatchStore,
  selected: Array<string>,
): void {
  const state = useOpenCanvas.getState()
  if (state.store !== store) return
  if (
    selected.length === state.selected.length &&
    selected.every((id, index) => id === state.selected[index])
  )
    return
  useOpenCanvas.setState({ selected })
}

export type OpenCanvasSnapshot = {
  canvasId: string
  title: string
  objectType?: string
  selectedNodeIds: Array<string>
  /** How the selection reads in a sentence: a block's name, or how many. */
  selectedLabel?: string
  /** Concise metadata for selected blocks (labels, ops, held/produced media kinds & asset IDs, roles). */
  selectedNodes?: Array<SelectedBlockSummary>
}

/** The open canvas as it is drawn now, or nothing when none is open. */
export function openCanvasSnapshot(): OpenCanvasSnapshot | undefined {
  const { store, selected, program } = useOpenCanvas.getState()
  const state = store?.getState()
  const patch = state?.view?.patch
  if (state && !state.loading && patch?.id) {
    const chosen = patch.nodes.filter((node) => selected.includes(node.id))
    const only = chosen.length === 1 ? chosen[0] : undefined
    const selectedLabel = only
      ? only.label?.trim() || state.specFor(only.op)?.title || 'One block'
      : chosen.length > 1
        ? `${chosen.length} nodes`
        : undefined
    const selectedNodes: Array<SelectedBlockSummary> = chosen.map((node) => {
      const heldItems = itemsOf(node.params?.items)
      const outputItems = Object.values(
        state.view?.status[node.id]?.outputs ?? {},
      ).flat()
      const items = heldItems.length > 0 ? heldItems : outputItems
      const mediaKinds = [...new Set(items.map((item) => item.kind))].filter(
        Boolean,
      )
      const assetIds = [
        ...new Set(
          items.flatMap((item) =>
            item.body.at === 'ref' && item.body.uri.startsWith(ASSET_URI_PREFIX)
              ? [item.body.uri]
              : [],
          ),
        ),
      ]
      const outgoingRole = patch.wires.find(
        (wire) => wire.from.node === node.id && wire.role,
      )?.role
      return {
        nodeId: node.id,
        label: node.label?.trim() || state.specFor(node.op)?.title || node.op,
        op: node.op,
        ...(mediaKinds.length > 0 ? { mediaKinds } : {}),
        ...(assetIds.length > 0 ? { assetIds } : {}),
        ...(outgoingRole ? { role: outgoingRole } : {}),
      }
    })
    return {
      canvasId: patch.id,
      title: patch.title?.trim() || 'Untitled canvas',
      selectedNodeIds: chosen.map((node) => node.id),
      ...(selectedLabel ? { selectedLabel } : {}),
      ...(selectedNodes.length > 0 ? { selectedNodes } : {}),
    }
  }
  if (program?.graphId) {
    const only =
      program.selectedNodes?.length === 1
        ? program.selectedNodes[0]
        : undefined
    const selectedLabel = only
      ? only.label
      : program.selectedNodeIds.length > 1
        ? `${program.selectedNodeIds.length} nodes`
        : undefined
    return {
      canvasId: program.graphId,
      title: program.title.trim() || 'Untitled media graph',
      objectType: 'theorem.canvas.program',
      selectedNodeIds: program.selectedNodeIds,
      ...(selectedLabel ? { selectedLabel } : {}),
      ...(program.selectedNodes?.length
        ? { selectedNodes: program.selectedNodes }
        : {}),
    }
  }
  return undefined
}

/**
 * Wait until every change made on the open canvas has been saved, so a message sent
 * from it is read against what the person sees.
 */
export async function openCanvasSaved(
  waitMs = 4000,
  target?: PatchStore,
): Promise<void> {
  const saved = target
    ? target.getState().waitForSave()
    : useOpenCanvas.getState().store?.getState().settled()
  if (!saved) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      saved,
      new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => {
          if (target)
            reject(
              new Error(
                'The canvas is still saving. Send again once the edits are saved.',
              ),
            )
          else resolve()
        }, waitMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Bring the open canvas up to date with a change made somewhere else (the assistant's),
 * if it is still the canvas `canvasId` names.
 */
export async function refreshOpenCanvas(canvasId: string): Promise<void> {
  const { store, program } = useOpenCanvas.getState()
  const state = store?.getState()
  if (state?.patchId === canvasId) {
    await state.adoptRemote()
    return
  }
  if (program?.graphId === canvasId && program.onRefresh) {
    await program.onRefresh()
  }
}
