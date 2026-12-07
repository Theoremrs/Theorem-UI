// SOURCING: zustand (as notes-workspace-state and context-actions keep their stores): the objects a person has marked in the library or the sidebar, shared so both surfaces select into one set. NP-TYPE-06
import { create } from 'zustand'

type Selection = {
  refs: ReadonlySet<string>
  /** The last one toggled, where a shift-click range starts. */
  anchor?: string
  toggle: (ref: string) => void
  /** Marks `ref` and every object between it and the anchor, in `order`. */
  range: (ref: string, order: readonly string[]) => void
  set: (refs: Iterable<string>) => void
  clear: () => void
}

export const useSelection = create<Selection>()((set, get) => ({
  refs: new Set(),
  toggle: (ref) =>
    set(({ refs }) => {
      const next = new Set(refs)
      if (!next.delete(ref)) next.add(ref)
      return { refs: next, anchor: ref }
    }),
  range: (ref, order) => {
    const { anchor, refs } = get()
    const from = anchor ? order.indexOf(anchor) : -1
    const to = order.indexOf(ref)
    if (from < 0 || to < 0) return get().toggle(ref)
    const [a, b] = from < to ? [from, to] : [to, from]
    set({ refs: new Set([...refs, ...order.slice(a, b + 1)]), anchor: ref })
  },
  set: (refs) => set({ refs: new Set(refs) }),
  clear: () => set({ refs: new Set(), anchor: undefined }),
}))
