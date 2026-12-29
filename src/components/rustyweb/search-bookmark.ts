import { z } from 'zod'

const key = 'theoremRustyWebReturn'
const bookmark = z.object({
  runId: z.string().min(1),
  scope: z.enum(['saved', 'web', 'both']),
  broad: z.boolean(),
  row: z.number().int().nonnegative(),
  visible: z.number().int().min(1).max(100),
  offset: z.number().nonnegative(),
  view: z.enum(['results', 'evidence', 'answer', 'canvas']),
  filters: z.array(
    z.tuple([
      z.enum(['domain', 'type', 'language', 'evidence']),
      z.number().int().nonnegative(),
    ]),
  ),
  details: z.boolean(),
})
export type SearchBookmark = z.infer<typeof bookmark>

export function rememberedSearch() {
  return bookmark.safeParse(window.history.state?.[key]).data
}

/** The history entry holds a run locator and view coordinates, never a result or query. */
export function rememberSearch(value: SearchBookmark) {
  window.history.replaceState({ ...window.history.state, [key]: value }, '')
}

export function forgetSearch() {
  const state = { ...window.history.state }
  if (!(key in state)) return
  delete state[key]
  window.history.replaceState(state, '')
}
