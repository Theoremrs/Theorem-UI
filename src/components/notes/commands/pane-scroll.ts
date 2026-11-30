// SOURCING: none: a note pane's scroll position kept across Back and Forward, read from and written to the pane's own scroller (the element inside it that scrolls)

/** The first element inside `root` that scrolls vertically, or `root` itself. */
export function scrollerOf(root: Element): Element {
  for (const element of root.querySelectorAll('*')) {
    const { overflowY } = getComputedStyle(element)
    if (overflowY === 'auto' || overflowY === 'scroll') return element
  }
  return root
}

const paneElement = (paneId: string) =>
  document.querySelector(`[data-note-pane="${CSS.escape(paneId)}"]`)

const saved = new Map<string, number>()

/** Keeps where the pane `paneId` is scrolled to, as it is about to leave. */
export function rememberScroll(paneId: string) {
  const pane = paneElement(paneId)
  if (pane) saved.set(paneId, scrollerOf(pane).scrollTop)
}

/** Scrolls the pane back to where it was left, once its content is tall enough to reach it. */
export function restoreScroll(paneId: string, frames = 40) {
  const top = saved.get(paneId)
  if (top === undefined) return
  const attempt = (left: number) => {
    const pane = paneElement(paneId)
    const scroller = pane && scrollerOf(pane)
    if (scroller) scroller.scrollTop = top
    if (left > 0 && (!scroller || scroller.scrollTop < top - 1))
      requestAnimationFrame(() => attempt(left - 1))
    else saved.delete(paneId)
  }
  attempt(frames)
}

export const forgetScroll = (paneId: string) => saved.delete(paneId)
