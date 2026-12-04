// SOURCING: none — native Theorem Terminal IDE surface replacing the retired Theia iframe (`IdeFrame`, SPEC-THEOREM-IDE-0.1 rev 0.3 Gate 2).
import { useActiveProject } from '@/components/shell/projects'
import { Workbench } from '@/components/workbench/workbench'
import type { IdeFileReference } from './ide-contract'

export interface TerminalIdeSurfaceProps {
  /** Whether the IDE is hosted inside a docked page beside a conversation or terminal. */
  docked?: boolean
  /** What Follow tracks when hosted beside another surface. */
  follows?: 'chat' | 'terminal'
  /** Callback when the user adds a selection from the IDE to chat. */
  onAddToChat?: (reference: IdeFileReference) => void
}

/**
 * Native Ratzilla/WASM Terminal IDE surface for the active project.
 * Replaces the retired browser-only Theia iframe (`/theia`).
 */
export function TerminalIdeSurface({
  docked = false,
}: TerminalIdeSurfaceProps) {
  const { project } = useActiveProject()
  const projectId = project?.projectId ?? 'default'
  const projectTitle = project?.title ?? 'Theorem Workspace'

  return (
    <div
      data-ide-surface="terminal-ide"
      data-ide-docked={docked ? 'true' : 'false'}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <Workbench
        projectId={projectId}
        projectTitle={projectTitle}
        shown
        companion={docked}
        immersive={!docked}
      />
    </div>
  )
}
