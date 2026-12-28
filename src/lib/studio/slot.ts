// SOURCING: zustand. What an interface and the graph beside it share: the place over
// the graph's canvas where the interface is designed, and pointing at the graph. The graph stays mounted under it, with its selection, viewport and
// runs: it is covered and set aside, never taken down.
import { create } from 'zustand'

interface CanvasSlot {
  /** Over the graph on screen, or nothing where there is none. */
  slot: HTMLElement | null
  /** The graph is covered, so nothing reaches it. */
  covered: boolean
  /** While pointing: what a press on a node does instead of choosing or moving it. */
  onNode?: (node: string) => void
}
export const useCanvasSlot = create<CanvasSlot>()(() => ({ slot: null, covered: false }))
export const setCanvasSlot = (slot: HTMLElement | null) => useCanvasSlot.setState({ slot })
