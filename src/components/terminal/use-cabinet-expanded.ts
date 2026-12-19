import { useMediaQuery } from '@base-ui/react/unstable-use-media-query'
import { useShell } from '@/components/shell/shell-state'

/**
 * Whether the cabinet is expanded as drawn: asked for, showing, and on a
 * desktop width. The workspace it covers reads the same answer, so a window
 * narrowed under an expanded cabinet is never left dimmed and inert.
 */
export function useCabinetExpanded() {
  const desktop = useMediaQuery('(min-width: 768px)', { noSsr: true })
  const asked = useShell((s) => s.cabinetExpanded && s.sideDrawer === 'outputs')
  return desktop && asked
}
