// SOURCING: dockview-core 8.8's panel api: isVisible is whether the panel is its group's active tab, and onDidVisibilityChange fires when that changes (DockviewPanel.updateParentGroup, runEvents); React's useSyncExternalStore to read it
import { useCallback, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

/** What ShownOnce reads of a dockview panel's api. */
export type VisibilityApi = {
  readonly isVisible: boolean
  onDidVisibilityChange: (
    listener: (event: { isVisible: boolean }) => void,
  ) => { dispose: () => void }
}

/**
 * Renders `children` from the first time the panel's tab is shown, and keeps
 * them mounted after. The notes dock renders every panel (`defaultRenderer`
 * "always"), so a tool added as a background tab would otherwise run its
 * loaders on open; Publish and Calendar each read the whole vault that way
 * (files-namespace PLAN.md, "Not in scope here").
 */
export function ShownOnce({
  api,
  children,
}: {
  api: VisibilityApi
  children: ReactNode
}) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscription = api.onDidVisibilityChange(onChange)
      return () => subscription.dispose()
    },
    [api],
  )
  const visible = useSyncExternalStore(subscribe, () => api.isVisible)
  const [shown, setShown] = useState(visible)
  // Latched while rendering, so hiding the tab again keeps the tool mounted.
  if (visible && !shown) setShown(true)
  return shown || visible ? <>{children}</> : null
}
