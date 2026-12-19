import { useMediaQuery } from '@base-ui/react/unstable-use-media-query'
import { useShell } from '@/components/shell/shell-state'

export function useCabinetExpanded() {
  const desktop = useMediaQuery('(min-width: 768px)', { noSsr: true })
  const asked = useShell((s) => s.cabinetExpanded && s.sideDrawer === 'outputs')
  return desktop && asked
}
