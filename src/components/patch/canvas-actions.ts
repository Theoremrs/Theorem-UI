// SOURCING: React context. What a node can ask its canvas to do. Nodes change their own
// content through the store; these are the things that need the canvas itself: where
// things are, what is selected, the node list.
import { createContext, useContext } from 'react'
import type { Item } from '@/lib/patch/types'

export type CanvasActions = {
  /** Open the node list to add a transformer fed by this node. */
  addAfter: (nodeId: string) => void
  /** Put these items on the canvas as a new input, next to the node they came from. */
  keep: (nodeId: string, items: ReadonlyArray<Item>) => void
  /** Put a transformer's result card away. It stays away until it is asked for again. */
  putResultAway: (nodeId: string) => void
  /** Bring a transformer's result card back. */
  showResult: (nodeId: string) => void
  /** Make this the one selected node, as if it had been clicked. */
  select: (nodeId: string) => void
  /** Run everything this node feeds directly. */
  runAfter: (nodeId: string) => void
  /** Zoom into working tier and align this node cleanly inside the visible viewport. */
  focusNode?: (nodeId: string) => void
  /** Select this node and open the fixed-screen-size block inspector. */
  openInspector?: (nodeId: string) => void
}

export const CanvasActionsContext = createContext<CanvasActions | undefined>(
  undefined,
)

export const useCanvasActions = () => useContext(CanvasActionsContext)

// A node made by double-clicking the canvas takes the cursor when it appears.
let wantsFocus: string | undefined

export function askFocus(nodeId: string) {
  wantsFocus = nodeId
}

export const isAskedToFocus = (nodeId: string) => wantsFocus === nodeId

/** The node has the cursor now; stop asking. */
export function focusTaken(nodeId: string) {
  if (wantsFocus === nodeId) wantsFocus = undefined
}

// A part made from the node list opens chosen, its dossier on its features, when it appears.
let wantsOpen: string | undefined

export function askOpen(nodeId: string) {
  wantsOpen = nodeId
}

/** Whether the node was asked to open; asking once is answered once. */
export function openAsked(nodeId: string): boolean {
  if (wantsOpen !== nodeId) return false
  wantsOpen = undefined
  return true
}
