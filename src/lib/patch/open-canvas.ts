// SOURCING: zustand (already the app's state library). Which canvas Spaces has open and
// what is selected on it, for the parts of the app that sit outside the canvas: the chat
// box sends its message from here, and brings back what the assistant changed; the
// sidebar's context header shows the canvas and holds its actions.
import { create } from 'zustand'
import type { PatchStore } from './store'

/** What the drawn canvas can be asked to do from outside it. */
export type OpenCanvasTools = {
  /** Open the list of blocks to add, in the middle of the canvas. */
  openNodeList: () => void
  /** Focus and select a specific block on the canvas (e.g. one awaiting approval or running). */
  focusNode?: (nodeId: string) => void
  /** Open the fixed-screen-size inspector for a specific block. */
  openInspector?: (nodeId: string) => void
}

type OpenCanvasState = {
  /** The open canvas's own store, while a canvas is open. */
  store?: PatchStore
  /** The open canvas's own controls, once it is drawn. */
  tools?: OpenCanvasTools
  /** Ids of the nodes selected on it. */
  selected: Array<string>
}

export const useOpenCanvas = create<OpenCanvasState>(() => ({ selected: [] }))

/** Say a canvas is open. Returns what says it closed. */
export function announceCanvas(
  store: PatchStore,
  tools?: OpenCanvasTools,
): () => void {
  useOpenCanvas.setState({ store, tools, selected: [] })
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
  selectedNodeIds: Array<string>
  /** How the selection reads in a sentence: a node's name, or how many. */
  selectedLabel?: string
}

/** The open canvas as it is drawn now, or nothing when none is open. */
export function openCanvasSnapshot(): OpenCanvasSnapshot | undefined {
  const { store, selected } = useOpenCanvas.getState()
  const state = store?.getState()
  const patch = state?.view?.patch
  if (!state || state.loading || !patch?.id) return undefined
  const chosen = patch.nodes.filter((node) => selected.includes(node.id))
  const only = chosen.length === 1 ? chosen[0] : undefined
  const selectedLabel = only
    ? only.label?.trim() || state.specFor(only.op)?.title || 'One node'
    : chosen.length > 1
      ? `${chosen.length} nodes`
      : undefined
  return {
    canvasId: patch.id,
    title: patch.title?.trim() || 'Untitled canvas',
    selectedNodeIds: chosen.map((node) => node.id),
    ...(selectedLabel ? { selectedLabel } : {}),
  }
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
  const state = useOpenCanvas.getState().store?.getState()
  if (state?.patchId !== canvasId) return
  await state.adoptRemote()
}
