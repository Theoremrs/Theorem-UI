// SOURCING: none: the App's own overlays, the ones the page does not know about
// (a legend, a readout, a caption floated over the picture). `KeepClear`
// (@theorem/annotate) registers one, and the annotation layer registers each
// note it places; the Dock and the layer read them, so a control and a note
// keep clear of each other though neither is inside the other's tree. One list
// for the whole frame, because that is what the frame is: one picture with a
// few things floating over it.
const regions = new Set<Element>()
const listeners = new Set<() => void>()

/** Keeps whatever floats in this frame clear of `element` until the cleanup is called. */
export function keepClear(element: Element): () => void {
  regions.add(element)
  for (const listener of listeners) listener()
  return () => {
    regions.delete(element)
    for (const listener of listeners) listener()
  }
}

/**
 * Whether a registered overlay is in the way now. A note whose subject has
 * left the layer, or a control behind a closed panel, is still registered but
 * not showing: nothing floats over it. The annotation layer marks a note it
 * hid `data-hidden`; `hidden` and `inert` are the page's own.
 */
const inTheWay = (element: Element): boolean =>
  element.isConnected && !element.closest('[hidden], [inert], [data-hidden]')

/** Every element floating things keep clear of in this frame, in registration order. */
export const keepClearRegions = (): ReadonlyArray<Element> =>
  [...regions].filter(inTheWay)

/** Calls `listener` after an overlay is registered or forgotten. */
export function onKeepClearChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
